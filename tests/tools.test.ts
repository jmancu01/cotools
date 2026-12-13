import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePlan, buildPrompt, sitePattern } from "../shared/tools";

test("Tool requests only disclose tag, count, previous plan and user instructions", () => {
  const prompt = buildPrompt(
    { tag: "article", count: 4, selector: "#account-99123 .private-class" },
    "Add a badge",
  );
  assert.doesNotMatch(prompt, /account-99123|private-class/);
  assert.match(prompt, /"tag":"article","count":4/);
  assert.match(prompt, /Add a badge/);
});

test("Allow a bounded declarative plan, including fenced JSON", () => {
  const plan = {
    name: "Reading mode",
    actions: [
      { kind: "color", value: "#ab1245" },
      { kind: "background", value: "#EDEDED" },
      { kind: "bold" },
      { kind: "size", value: 18 },
      { kind: "badge", value: "Read later" },
      { kind: "dismiss", value: "Done" },
    ],
  };
  assert.deepEqual(
    parsePlan("```json\n" + JSON.stringify(plan) + "\n```"),
    plan,
  );
  assert.deepEqual(
    parsePlan('{"name":"No banners","actions":[{"kind":"hide"}]}').actions,
    [{ kind: "hide" }],
  );
});

test("Reject unknown actions, markup, scripts, styles, selectors and excessive sizes", () => {
  for (const actions of [
    [],
    [{ kind: "eval", value: "code" }],
    [{ kind: "hide" }, { kind: "bold" }],
    [{ kind: "bold" }, { kind: "bold" }],
    [{ kind: "size", value: 200 }],
    [{ kind: "size", value: 20.5 }],
    [{ kind: "background", value: "url(https://example.test)" }],
    [{ kind: "color", value: "#112233!important" }],
    [{ kind: "badge", value: "<img>" }],
    [{ kind: "dismiss", value: "x".repeat(41) }],
    [{ kind: "hide", selector: "body" }],
    [{ kind: "color", value: "#abcdef", extra: true }],
  ])
    assert.throws(() =>
      parsePlan(JSON.stringify({ name: "Bad tool", actions })),
    );
  assert.throws(() =>
    parsePlan('{"name":"Bad","selector":"body","actions":[{"kind":"hide"}]}'),
  );
  assert.throws(() => parsePlan('{"unsupported":true}'), /not supported/);
  assert.throws(() => parsePlan("x".repeat(4097)));
});

test("Optional permissions only target one HTTP or HTTPS host", () => {
  assert.equal(
    sitePattern("https://shop.example.test"),
    "https://shop.example.test/*",
  );
  assert.equal(sitePattern("http://localhost:8080"), "http://localhost/*");
  for (const value of [
    "https://*.test",
    "https://a.test/path",
    "https://a.test?q=1",
    "file:///",
    "chrome://settings",
    "https://user@a.test",
  ])
    assert.throws(() => sitePattern(value));
});
