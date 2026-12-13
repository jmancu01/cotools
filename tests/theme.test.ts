import { test } from "node:test";
import assert from "node:assert/strict";
import { defineTool, defineTheme, badge, dismissButton } from "../sdk/index";
import { twitterRetro } from "../sdk/twitter-retro";
import { parseTheme, themePrompt } from "../sdk/theme";
import { maxPrompt } from "../shared/protocol";
import { revise, type Tool } from "../shared/tools";

test("The SDK validates shared controls and theme components", () => {
  const card = defineTool({
    name: "Review",
    actions: [badge("New"), dismissButton("Archive")],
  });
  assert.equal(card.actions.length, 2);
  assert.throws(() => defineTool({ name: "Bad", actions: [badge("<a>")] }));
  assert.deepEqual(
    parseTheme(
      "\x60\x60\x60json\n" + JSON.stringify(twitterRetro) + "\n\x60\x60\x60",
    ),
    twitterRetro,
  );
  assert.throws(() => defineTheme({ name: "Empty", rules: [] }));
  const prompt = themePrompt("x".repeat(3000), twitterRetro);
  assert.ok(prompt.length <= maxPrompt);
  assert.doesNotMatch(prompt, /x\.com|data-testid|aria-label/);
  assert.match(prompt, /aaddff/);
});
test("Styles reject selectors, external resources, invalid values and undeclared properties", () => {
  const rule = { component: "header", style: { color: "#abc123" } };
  for (const rules of [
    [rule, rule],
    [{ ...rule, selector: "body" }],
    [{ ...rule, component: "__proto__" }],
    [{ ...rule, component: "body *" }],
    [{ component: "page", style: { display: "none" } }],
    ...[
      {},
      { icon: "bird" },
      { padding: 1000 },
      { padding: 0.5 },
      { "font-size": "12px" },
      { "background-color": "url(https://example.test)" },
      { color: "#ffffff!important" },
      { position: "fixed" },
      { "font-family": "var(--unsafe)" },
      { constructor: "name" },
      { display: "flex;opacity:0" },
    ].map((style) => [{ ...rule, style }]),
  ])
    assert.throws(() => parseTheme(JSON.stringify({ name: "Bad", rules })));
  assert.throws(() =>
    parseTheme(JSON.stringify({ ...twitterRetro, origin: "https://test.com" })),
  );
  assert.throws(() => parseTheme("x".repeat(8193)));
});
test("Version snapshots are bounded and do not include permissions or nested history", () => {
  const original: Tool = {
    id: "one",
    origin: "https://example.test",
    plan: twitterRetro,
    target: null,
    enabled: false,
  };
  let current: Tool = original;
  for (let i = 2; i <= 14; i++) {
    current = revise(
      current,
      { ...original, plan: { ...twitterRetro, name: "Edit " + i } },
      i,
    );
    assert.equal(current.version, i);
  }
  assert.equal(current.history!.length, 9);
  assert.equal(current.history![0]!.version, 5);
  assert.equal(current.history!.at(-1)!.plan.name, "Edit 13");
  for (const item of current.history!)
    for (const key of ["history", "enabled", "origin", "id"])
      assert.ok(!(key in item));
});
