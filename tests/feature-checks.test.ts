import { test } from "node:test";
import assert from "node:assert/strict";
import {
  nextReport,
  parseCheck,
  type Evidence,
} from "../shared/feature-checks";
import {
  decision,
  incident,
  repairCode,
} from "../entrypoints/sidepanel/repair";
import type { App } from "../shared/apps";

const app = { updatedAt: 1, js: "" } as App;
const broken: Evidence = {
  id: "shorts",
  status: "failed",
  found: 4,
  failed: 1,
};
const unknown: Evidence = {
  id: "shorts",
  status: "unknown",
  found: 0,
  failed: 0,
};
const first = nextReport(app, [broken], false, undefined, 0);
const second = nextReport(app, [broken], false, first, 2000);
const confirmed = nextReport(app, [broken], false, second, 4000);

test("require consistent, spaced observations for the same revision and feature", () => {
  assert.equal(nextReport(app, [broken], false, first, 40).failures, 1);
  assert.equal(second.failures, 2);
  assert.equal(confirmed.failures, 3);
  assert.equal(nextReport(app, [unknown], false, second).failures, 0);
  assert.equal(
    nextReport(app, [{ ...broken, status: "not_applicable" }], false, second)
      .failures,
    0,
  );
  assert.equal(
    nextReport(app, [{ ...broken, id: "footer" }], false, second).failures,
    1,
  );
  assert.equal(
    nextReport({ ...app, updatedAt: 2 }, [broken], false, second).failures,
    1,
  );
  const script = nextReport(app, [unknown], true, second);
  assert.equal(script.failures, 1);
  assert.notEqual(incident(script), incident(second));
});

test("asking is the default, refusal and automatic retry limits survive new samples", () => {
  assert.equal(decision(first, { mode: "always" }), "wait");
  assert.equal(decision(confirmed, {}), "ask");
  assert.equal(decision(confirmed, { mode: "always" }), "auto");
  assert.equal(decision(confirmed, { mode: "never" }), "manual");
  const muted = { dismissed: incident(confirmed) };
  const again = nextReport(app, [{ ...broken, failed: 2 }], false, confirmed);
  assert.equal(decision(again, muted), "manual");
  assert.equal(decision({ ...again, updatedAt: 2 }, muted), "ask");
  assert.equal(
    decision(again, { mode: "always", lastAttempt: Date.now() }),
    "manual",
  );
});

test("persist selectors only, and prevent repair replies from replacing checks or adding script access", () => {
  const check = { selector: "[data-short]", expect: "hidden" };
  assert.deepEqual(parseCheck({ ...check, js: "unexpected()" }), check);
  assert.throws(() => parseCheck({ ...check, expect: "matches" }));
  assert.throws(() => parseCheck({ ...check, selector: "" }));
  assert.throws(() => parseCheck({ ...check, expect: "always-pass" }));
  assert.throws(() =>
    repairCode(app, JSON.stringify({ css: "", js: "run()" })),
  );
  assert.throws(() =>
    repairCode(app, JSON.stringify({ css: "", js: "", features: [] })),
  );
  assert.deepEqual(repairCode(app, '{"css":"b{}","js":""}'), {
    css: "b{}",
    js: "",
  });
});
