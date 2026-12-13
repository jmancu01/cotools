// Shapes and pure helpers shared by the page inspector and the side panel.
// Node IDs are local to one observation. They never come from the page.

export type Sample = {
  id: number;
  kind: string;
  name: string;
  parent: number | null;
  depth: number;
  visible: boolean;
  width: number;
  height: number;
  state: Record<string, string | boolean>;
  style: Record<string, string>;
};
export type Snapshot = { nodes: Sample[]; truncated: boolean };

// An element the user chose with the picker.
export type Picked = {
  selector: string;
  kind: string;
  label: string;
  width: number;
  height: number;
  similar?: { selector: string; count: number };
  // The user chose every similar element, not only this one.
  all?: boolean;
  url: string;
};

export type InspectResult = {
  name: string;
  selector: string;
  matches: number;
  similar?: { selector: string; count: number };
  box: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number };
  visible: boolean;
  attributes: Record<string, string>;
  state: Record<string, string | boolean>;
  style: Record<string, string>;
  text: string;
  tree: {
    depth: number;
    name: string;
    width: number;
    height: number;
    visible: boolean;
    // Its id, when the name shows a label instead, so a selector is still at hand.
    id?: string;
  }[];
  truncated: boolean;
};

export type Control = {
  name: string;
  selector: string;
  state: Record<string, string | boolean>;
  detail?: string;
  offscreen: boolean;
};
export type ControlList = {
  controls: Control[];
  total: number;
  scanned: number;
  truncated: boolean;
};

export type Grouped = { parent: string; items: string[]; count: number };
export type Observation = {
  action: string;
  result?: string;
  error?: string;
  settled: boolean;
  elapsedMs: number;
  url: string;
  urlChanged: boolean;
  requests: { fetch: number; xhr: number };
  interactions: string[];
  attributes: {
    target: string;
    name: string;
    from: string | null;
    to: string | null;
  }[];
  added: Grouped[];
  removed: Grouped[];
  text: { target: string; now: string }[];
  shown: string[];
  hidden: string[];
  other: string[];
  omitted: number;
  // A structure-independent summary used to compare two implementations.
  fingerprint: string[];
  sampled: number;
  truncated: boolean;
};

const props = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
    (key) => a[key] !== b[key],
  );

// State that changes without an attribute mutation, so only the samples see it.
const propertyState = new Set(["checked"]);

// Compare two samples of the same root. Attribute changes, additions and
// removals come from the mutation log, which covers every element. Only the
// top-most element that appears or disappears is reported. `contains` says
// whether a node holds another change, so a container that grows because a
// child opened is not reported as a separate change.
export function diffSnapshots(
  before: Snapshot,
  after: Snapshot,
  contains: (id: number) => boolean = () => false,
) {
  const previous = new Map(before.nodes.map((node) => [node.id, node]));
  const shown: Sample[] = [];
  const hidden: Sample[] = [];
  const other: string[] = [];
  const fingerprint: string[] = [];
  const toggled = new Set<number>();
  for (const node of after.nodes) {
    const old = previous.get(node.id);
    if (!old) continue;
    if (old.visible !== node.visible) {
      toggled.add(node.id);
      if (node.parent !== null && toggled.has(node.parent)) continue;
      (node.visible ? shown : hidden).push(node);
      fingerprint.push(`${node.kind} visible ${old.visible} → ${node.visible}`);
      continue;
    }
    if (node.parent !== null && toggled.has(node.parent)) {
      toggled.add(node.id);
      continue;
    }
    const changed: string[] = [];
    for (const key of props(old.state, node.state)) {
      if (!propertyState.has(key)) continue;
      const change = `${key} ${old.state[key] ?? "unset"} → ${node.state[key] ?? "unset"}`;
      changed.push(change);
      fingerprint.push(`${node.kind} ${change}`);
    }
    for (const key of props(old.style, node.style))
      changed.push(`${key} ${old.style[key]} → ${node.style[key]}`);
    if (
      (old.width !== node.width || old.height !== node.height) &&
      !contains(node.id)
    )
      changed.push(
        `size ${old.width}×${old.height} → ${node.width}×${node.height}`,
      );
    if (changed.length) other.push(`${node.name}: ${changed.join(", ")}`);
  }
  return { shown, hidden, other, fingerprint };
}

// Compare the behavior of two observations without relying on markup:
// each fingerprint entry is a change of a kind of element, such as
// "button aria-expanded false → true".
export function compareFingerprints(reference: string[], candidate: string[]) {
  const remaining = new Map<string, number>();
  for (const entry of candidate)
    remaining.set(entry, (remaining.get(entry) ?? 0) + 1);
  const missing: string[] = [];
  let matched = 0;
  for (const entry of reference) {
    const count = remaining.get(entry) ?? 0;
    if (count) {
      matched++;
      remaining.set(entry, count - 1);
    } else missing.push(entry);
  }
  const extra = [...remaining].flatMap(([entry, count]) =>
    Array<string>(count).fill(entry),
  );
  return { matched, missing, extra };
}

const list = (items: string[], max = 12) =>
  items.length > max
    ? [...items.slice(0, max), `… and ${items.length - max} more`]
    : items;
const quote = (value: string | null) =>
  value === null ? "(none)" : JSON.stringify(value);

export function formatObservation(
  id: string,
  o: Observation,
  comparison?: { to: string; reference: string[] },
) {
  const lines = [
    `Observation ${id}: ${o.action}.`,
    (o.settled
      ? `The page settled after ${o.elapsedMs} ms.`
      : `Still changing after ${o.elapsedMs} ms; pass a larger wait or until.`) +
      ` Requests: ${o.requests.fetch} fetch, ${o.requests.xhr} XHR.` +
      (o.urlChanged ? ` URL changed to ${o.url}.` : " URL unchanged."),
  ];
  if (o.error) lines.push("The action threw: " + o.error);
  if (o.result !== undefined) lines.push("Returned: " + o.result);
  if (o.interactions.length)
    lines.push("User actions: " + o.interactions.join("; "));
  const section = (title: string, items: string[]) => {
    if (items.length) lines.push(title, ...list(items).map((i) => "- " + i));
  };
  section("Became visible:", o.shown);
  section("Became hidden:", o.hidden);
  section(
    "Attributes:",
    o.attributes.map(
      (a) => `${a.target}: ${a.name} ${quote(a.from)} → ${quote(a.to)}`,
    ),
  );
  const grouped = (g: Grouped) =>
    `${g.count} in ${g.parent}: ${g.items.join(", ")}${g.count > g.items.length ? ", …" : ""}`;
  section("Added:", o.added.map(grouped));
  section("Removed:", o.removed.map(grouped));
  section(
    "Text:",
    o.text.map((t) => `${t.target} now ${JSON.stringify(t.now)}`),
  );
  section("Other changes:", o.other);
  const total =
    o.shown.length +
    o.hidden.length +
    o.attributes.length +
    o.added.length +
    o.removed.length +
    o.text.length +
    o.other.length;
  if (!total) lines.push("No change was observed in the watched element.");
  if (o.omitted) lines.push(`${o.omitted} further mutations were omitted.`);
  if (o.truncated)
    lines.push(
      `Visibility and styles were sampled for the first ${o.sampled} elements only. Watch a smaller container for complete results.`,
    );
  if (comparison) {
    const { matched, missing, extra } = compareFingerprints(
      comparison.reference,
      o.fingerprint,
    );
    if (!missing.length && !extra.length)
      lines.push(
        `Matches ${comparison.to}: the same ${matched} state, visibility and element changes.`,
      );
    else {
      lines.push(`Differs from ${comparison.to} (${matched} changes match).`);
      section(`Missing compared with ${comparison.to}:`, missing);
      section(`Not in ${comparison.to}:`, extra);
    }
  }
  return lines.join("\n");
}

const entries = (record: Record<string, unknown>, separator = "=") =>
  Object.entries(record)
    .map(([key, value]) => key + separator + value)
    .join(" · ");

export function formatInspect(r: InspectResult) {
  const lines = [
    `${r.name} — selector: ${r.selector}`,
    `${r.box.width}×${r.box.height} at (${r.box.x}, ${r.box.y}) in a ${r.viewport.width}×${r.viewport.height} viewport · ${r.visible ? "visible" : "hidden"}` +
      (r.matches > 1 ? ` · the selector matches ${r.matches} elements` : ""),
  ];
  if (r.similar)
    lines.push(`${r.similar.count} similar elements: ${r.similar.selector}`);
  if (Object.keys(r.attributes).length)
    lines.push(
      "Attributes: " +
        Object.entries(r.attributes)
          .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
          .join(" "),
    );
  if (Object.keys(r.state).length) lines.push("State: " + entries(r.state));
  lines.push("Style: " + entries(r.style, " "));
  if (r.text) lines.push("Text: " + JSON.stringify(r.text));
  lines.push(
    `Subtree (${r.tree.length}${r.truncated ? " first" : ""} elements):`,
    ...r.tree.map(
      (n) =>
        "  ".repeat(Math.min(n.depth, 12)) +
        `${n.name}${n.id ? " #" + n.id : ""} ${n.width}×${n.height}${n.visible ? "" : " (hidden)"}`,
    ),
  );
  return lines.join("\n");
}

export function formatControls(r: ControlList) {
  if (!r.controls.length)
    return `No visible controls matched (scanned ${r.scanned} elements).`;
  const lines = [
    `${r.total} visible controls${r.truncated ? " (scan stopped early)" : ""}; showing ${r.controls.length}:`,
  ];
  r.controls.forEach((c, i) => {
    const parts = [c.name];
    if (Object.keys(c.state).length) parts.push(entries(c.state));
    if (c.detail) parts.push(c.detail);
    if (c.offscreen) parts.push("offscreen");
    lines.push(`${i + 1}. ${parts.join(" · ")} — ${c.selector}`);
  });
  return lines.join("\n");
}

export function describePicks(picks: Picked[]) {
  if (!picks.length) return [];
  return [
    "The user selected these elements with the picker. Words like “this” or “these” refer to them:",
    ...picks.map((p, i) => {
      const base = `${i + 1}. ${p.kind}${p.label ? ` "${p.label}"` : ""} (${p.width}×${p.height}), selector \`${p.selector}\``;
      if (p.all && p.similar)
        return `${base}; the user chose all ${p.similar.count} similar elements: \`${p.similar.selector}\``;
      return p.similar
        ? `${base}; ${p.similar.count} similar elements: \`${p.similar.selector}\``
        : base;
    }),
    "Selected on " + [...new Set(picks.map((p) => p.url))].join(", "),
  ];
}
