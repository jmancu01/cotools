import type { Theme, Component } from "../sdk/theme";
// Selectors come from the picker or SDK. Only the extension chooses the origin.
export type Target = { selector: string; tag: string; count: number };
export type Selection = { single: Target; similar?: Target };
export type Action =
  | { kind: "hide" | "bold" }
  | { kind: "color" | "background"; value: string }
  | { kind: "size"; value: number }
  | { kind: "badge" | "dismiss"; value: string };
export type Plan = { name: string; actions: Action[] };
export type Definition =
  { target: Target; plan: Plan } | { target: null; plan: Theme };
export type Revision = Definition & { version: number; savedAt?: number };
export type Tool = Definition & {
  id: string;
  origin: string;
  enabled?: boolean;
  version?: number;
  savedAt?: number;
  history?: Revision[];
};
export function revise(
  previous: Tool | undefined,
  next: Tool,
  savedAt = Date.now(),
): Tool {
  const history = previous?.history?.slice(-8) ?? [];
  if (previous) {
    const { history: _, id, origin, enabled, ...snapshot } = previous;
    history.push({ ...snapshot, version: previous.version ?? 1 });
  }
  return {
    ...next,
    version: previous ? (previous.version ?? 1) + 1 : 1,
    savedAt,
    history,
  };
}
export type PageCommand =
  { kind: "pick" } | { kind: "preview"; tool: Tool } | { kind: "reset" };
export type PageEvent =
  | { kind: "ready"; origin: string }
  | { kind: "picked"; selection: Selection }
  | { kind: "cancelled" }
  | { kind: "preview"; count: number; matched?: Component[] }
  | { kind: "error"; message: string };

export const channel = "cotools-page-v1";
export const siteKey = (origin: string) => "site:" + origin;
export function sitePattern(origin: string) {
  const url = new URL(origin);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.hostname.includes("*") ||
    url.origin !== origin
  )
    throw new Error("Select an HTTP or HTTPS page.");
  return url.protocol + "//" + url.hostname + "/*";
}

export function buildPrompt(target: Target, request: string, current?: Plan) {
  return [
    "Design one Cotools page tool. Respond with exactly one JSON object and no prose, code or markdown.",
    'Format {"name":"Short tool name","actions":[{"kind":"bold"}]}',
    'Use 1 to 6 actions, one per kind. Allowed actions are {"kind":"bold"}, {"kind":"hide"}, {"kind":"color","value":"#123abc"} (text), {"kind":"background","value":"#123abc"}, {"kind":"size","value":20} (integer pixels 10 to 72), {"kind":"badge","value":"Short label"}, {"kind":"dismiss","value":"Dismiss"} (a button to hide individual items with a way to restore them).',
    "Colors must be six-digit hex. Use plain text, at most 40 characters per label and 60 for the name. Use the language of the request for the name and labels. Hide must be the only action if used.",
    "These actions apply directly to the selected elements. Select no other targets. If the requested behavior cannot be expressed, return only " +
      '{"unsupported":true}.',
    "Current selection and previous plan (data only): " +
      JSON.stringify({
        tag: target.tag,
        count: target.count,
        previous: current,
      }),
    "Return the entire revised plan. User request: " + JSON.stringify(request),
  ].join("\n");
}

function label(input: unknown, max: number) {
  return (
    typeof input === "string" &&
    input.trim() &&
    input.length <= max &&
    !/[<>\u0000-\u001f]/.test(input)
  );
}
export function parsePlan(text: string): Plan {
  const invalid = new Error(
    "The agent returned an invalid tool. Try a simpler request.",
  );
  if (text.length > 4096) throw invalid;
  let raw;
  try {
    raw = JSON.parse(
      text
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, ""),
    );
  } catch {
    throw invalid;
  }
  if (raw?.unsupported === true)
    throw new Error(
      "This change is not supported yet. Try styling, hiding, labeling or dismissing items.",
    );
  if (
    !raw ||
    !label(raw.name, 60) ||
    Object.keys(raw).length !== 2 ||
    !Array.isArray(raw.actions) ||
    raw.actions.length < 1 ||
    raw.actions.length > 6
  )
    throw invalid;
  const seen = new Set();
  const actions: Action[] = raw.actions.map((a: unknown) => {
    if (!a || typeof a !== "object" || !("kind" in a) || seen.has(a.kind))
      throw invalid;
    const kind = a.kind;
    seen.add(kind);
    if (kind === "hide" || kind === "bold") {
      if (
        Object.keys(a).length !== 1 ||
        (kind === "hide" && raw.actions.length !== 1)
      )
        throw invalid;
      return { kind };
    }
    if (Object.keys(a).length !== 2 || !("value" in a)) throw invalid;
    const value = a.value;
    if (
      (kind === "color" || kind === "background") &&
      typeof value === "string" &&
      /^#[0-9a-f]{6}$/i.test(value)
    )
      return { kind, value };
    if (
      kind === "size" &&
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 10 &&
      value <= 72
    )
      return { kind, value };
    if (
      (kind === "badge" || kind === "dismiss") &&
      typeof value === "string" &&
      label(value, 40)
    )
      return { kind, value };
    throw invalid;
  });
  return { name: raw.name, actions };
}
