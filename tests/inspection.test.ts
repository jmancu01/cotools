import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compareFingerprints,
  describePicks,
  diffSnapshots,
  formatControls,
  formatObservation,
  type Observation,
  type Sample,
} from "../shared/inspection";

function node(
  id: number,
  parent: number | null,
  change: Partial<Sample> = {},
): Sample {
  return {
    id,
    kind: "div",
    name: "div#n" + id,
    parent,
    depth: parent === null ? 0 : 1,
    visible: true,
    width: 100,
    height: 20,
    state: {},
    style: { color: "rgb(0, 0, 0)" },
    ...change,
  };
}
const snap = (nodes: Sample[]) => ({ nodes, truncated: false });

test("Only the top-most element that appears is reported", () => {
  const before = snap([
    node(1, null),
    node(2, 1, { kind: "section", visible: false, height: 0 }),
    node(3, 2, { kind: "li", visible: false }),
  ]);
  const after = snap([
    node(1, null, { height: 120 }),
    node(2, 1, { kind: "section", height: 100 }),
    node(3, 2, { kind: "li" }),
  ]);
  const diff = diffSnapshots(before, after, (id) => id === 1);
  assert.deepEqual(
    diff.shown.map((n) => n.id),
    [2],
  );
  assert.deepEqual(diff.fingerprint, ["section visible false → true"]);
  // The container grew because its child opened, so its size is not news.
  assert.deepEqual(diff.other, []);
  // Without that knowledge the size change is reported.
  assert.deepEqual(diffSnapshots(before, after).other, [
    "div#n1: size 100×20 → 100×120",
  ]);
});

test("Property-only state and style changes are reported", () => {
  const before = snap([
    node(1, null, { kind: "input", state: { checked: false } }),
    node(2, null, { state: { "aria-expanded": "false" } }),
  ]);
  const after = snap([
    node(1, null, {
      kind: "input",
      state: { checked: true },
      style: { color: "rgb(255, 0, 0)" },
    }),
    node(2, null, { state: { "aria-expanded": "true" } }),
  ]);
  const diff = diffSnapshots(before, after);
  assert.deepEqual(diff.other, [
    "div#n1: checked false → true, color rgb(0, 0, 0) → rgb(255, 0, 0)",
  ]);
  // ARIA changes come from the mutation log instead.
  assert.deepEqual(diff.fingerprint, ["input checked false → true"]);
});

test("Fingerprints compare behavior regardless of markup", () => {
  const reference = [
    "button aria-expanded false → true",
    "section visible false → true",
    "added li",
    "added li",
  ];
  assert.deepEqual(compareFingerprints(reference, [...reference].reverse()), {
    matched: 4,
    missing: [],
    extra: [],
  });
  assert.deepEqual(
    compareFingerprints(reference, [
      "button aria-expanded false → true",
      "added li",
      "added div",
    ]),
    {
      matched: 2,
      missing: ["section visible false → true", "added li"],
      extra: ["added div"],
    },
  );
});

function observation(change: Partial<Observation> = {}): Observation {
  return {
    action: 'clicked button "Details" (#open)',
    settled: true,
    elapsedMs: 420,
    url: "https://example.com/",
    urlChanged: false,
    requests: { fetch: 1, xhr: 0 },
    interactions: [],
    attributes: [
      {
        target: 'button "Details" (#open)',
        name: "aria-expanded",
        from: "false",
        to: "true",
      },
    ],
    added: [
      { parent: "ul#items (#items)", items: ['li "A"', 'li "B"'], count: 2 },
    ],
    removed: [],
    text: [],
    shown: ["section#details (#details), 300×80"],
    hidden: [],
    other: [],
    omitted: 0,
    fingerprint: ["button aria-expanded false → true", "added li", "added li"],
    sampled: 12,
    truncated: false,
    ...change,
  };
}

test("Observations read as a short report", () => {
  const text = formatObservation("o1", observation());
  assert.match(text, /^Observation o1: clicked button "Details" \(#open\)\./);
  assert.match(
    text,
    /settled after 420 ms\. Requests: 1 fetch, 0 XHR\. URL unchanged\./,
  );
  assert.match(text, /Became visible:\n- section#details/);
  assert.match(text, /aria-expanded "false" → "true"/);
  assert.match(text, /- 2 in ul#items \(#items\): li "A", li "B"/);

  const quiet = formatObservation(
    "o2",
    observation({
      settled: false,
      attributes: [],
      added: [],
      shown: [],
      truncated: true,
    }),
  );
  assert.match(quiet, /Still changing after 420 ms/);
  assert.match(quiet, /No change was observed/);
  assert.match(quiet, /first 12 elements only/);
});

test("compare_to reports matches and differences", () => {
  const reference = observation().fingerprint;
  assert.match(
    formatObservation("o2", observation(), { to: "o1", reference }),
    /Matches o1: the same 3 state, visibility and element changes\./,
  );
  const different = formatObservation(
    "o2",
    observation({ fingerprint: ["button aria-expanded false → true"] }),
    { to: "o1", reference },
  );
  assert.match(different, /Differs from o1 \(1 changes match\)/);
  assert.match(different, /Missing compared with o1:\n- added li\n- added li/);
});

test("Controls and picks are described with their selectors", () => {
  assert.equal(
    formatControls({
      controls: [
        {
          name: 'button "Details"',
          selector: "#open",
          state: { "aria-expanded": "false" },
          detail: "controls section#details (hidden)",
          offscreen: false,
        },
      ],
      total: 1,
      scanned: 40,
      truncated: false,
    }),
    '1 visible controls; showing 1:\n1. button "Details" · aria-expanded=false · controls section#details (hidden) — #open',
  );
  const lines = describePicks([
    {
      selector: "#grid > div:nth-of-type(2)",
      kind: "div",
      label: "Card two",
      width: 200,
      height: 90,
      similar: { selector: "#grid > div.card", count: 3 },
      all: true,
      url: "https://example.com/",
    },
  ]);
  assert.equal(
    lines[1],
    '1. div "Card two" (200×90), selector `#grid > div:nth-of-type(2)`; the user chose all 3 similar elements: `#grid > div.card`',
  );
  assert.deepEqual(describePicks([]), []);
});
