import type { App, Feature } from "./apps";

// Persist data, never generated scripts to evaluate on every mutation.
export type FeatureCheck = {
  selector: string;
  expect: "hidden" | "visible" | "matches";
  matches?: string;
  scope?: string;
};
export type Evidence = {
  id: string;
  status:
    | "passed"
    | "failed"
    | "unknown"
    | "not_applicable"
    | "invalid"
    | "unchecked";
  found: number;
  failed: number;
};
export type Report = {
  updatedAt: number;
  results: Evidence[];
  runtimeError: boolean;
  failures: number;
  checkedAt: number;
};
export type Health = Record<string, Report>;
export const healthKey = (id: number) => "appHealth:" + id;

export function parseCheck(value: unknown): FeatureCheck {
  const { selector, expect, matches, scope } = (value ?? {}) as FeatureCheck;
  const valid = (s: unknown) =>
    typeof s === "string" && s.trim().length && s.length <= 512;
  if (
    !valid(selector) ||
    !["hidden", "visible", "matches"].includes(expect) ||
    (scope !== undefined && !valid(scope)) ||
    (expect === "matches" ? !valid(matches) : matches !== undefined)
  )
    throw new Error(
      "Invalid feature check. Supply a selector and expect hidden, visible or matches (with a matches selector).",
    );
  return {
    selector,
    expect,
    ...(matches && { matches }),
    ...(scope && { scope }),
  };
}

// Chrome serializes this function into an isolated world. Keep it self-contained.
export function measure(features: Feature[]): Evidence[] {
  return features.map(({ id, check }) => {
    const empty = { id, found: 0, failed: 0 };
    if (!check) return { ...empty, status: "unchecked" };
    try {
      const root = check.scope ? document.querySelector(check.scope) : document;
      if (check.matches) document.documentElement.matches(check.matches);
      const targets = (root ?? document).querySelectorAll(check.selector);
      if (!root) return { ...empty, status: "not_applicable" };
      if (!targets.length) return { ...empty, status: "unknown" };
      let failed = 0;
      for (const el of targets) {
        const pass =
          check.expect === "matches"
            ? el.matches(check.matches!)
            : el.checkVisibility({
                checkOpacity: true,
                checkVisibilityCSS: true,
              }) ===
              (check.expect === "visible");
        if (!pass) failed++;
      }
      return {
        id,
        found: targets.length,
        failed,
        status: failed ? "failed" : "passed",
      };
    } catch {
      return { ...empty, status: "invalid" };
    }
  });
}

export async function checkFeatures(tabId: number, features: Feature[]) {
  const [result] = await browser.scripting.executeScript({
    target: { tabId },
    func: measure,
    args: [features],
  });
  if (!result?.result) throw new Error("The page could not be checked.");
  return result.result;
}

export function describeEvidence(result: Evidence) {
  switch (result.status) {
    case "passed":
      return `Passed · ${result.found} checked`;
    case "failed":
      return `Failed · ${result.failed} of ${result.found}`;
    case "unknown":
      return "Unverified · no matches";
    case "not_applicable":
      return "Outside this view";
    case "invalid":
      return "Invalid check";
    case "unchecked":
      return "No local check";
  }
}

export function failureKey(report: Pick<Report, "results" | "runtimeError">) {
  return JSON.stringify([
    report.runtimeError,
    report.results.filter((r) => r.status === "failed").map((r) => r.id),
  ]);
}

export function nextReport(
  app: App,
  results: Evidence[],
  runtimeError: boolean,
  prior?: Report,
  now = Date.now(),
): Report {
  const failed = runtimeError || results.some((r) => r.status === "failed");
  const same =
    prior &&
    prior.updatedAt === app.updatedAt &&
    failureKey(prior) === failureKey({ results, runtimeError });
  // Mutation bursts must not count as independent confirmations.
  const advance = same && now - prior.checkedAt >= 1500;
  return {
    results,
    runtimeError,
    updatedAt: app.updatedAt,
    failures: !failed
      ? 0
      : !same
        ? 1
        : Math.min(3, prior.failures + Number(advance)),
    checkedAt: same && !advance ? prior.checkedAt : now,
  };
}
