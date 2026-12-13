#!/usr/bin/env node
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { text } from "node:stream/consumers";

const args = process.argv.slice(2);
const write = (e) => console.log(JSON.stringify(e));
if (args[0] === "--version") {
  console.log("Test CLI");
} else if (args[0] === "auth") {
  write({ loggedIn: true, email: "never-forward-this@example.com" });
} else {
  assert(args.includes("--restricted") && args.includes("--strict-mcp-config"));
  assert.equal(args[args.indexOf("--tools") + 1], "");
  const prompt = (await text(process.stdin)).replace(
    /^Answer briefly[^\n]*\n\n/,
    "",
  );
  const resume = args.includes("--resume");
  const session_id = resume ? args[args.indexOf("--resume") + 1] : randomUUID();
  write({ type: "system", session_id });
  if (prompt === "Fail") process.exit(1);
  const builder = prompt.startsWith("Design one Cotools page tool.");
  if (builder) assert(!/SECRET_PRODUCT|shop.test|private-class/.test(prompt));
  const theme = prompt.startsWith("Design one Cotools site theme.");
  if (theme) {
    assert(!/SECRET_POST|x\.com|private-class/.test(prompt));
    if (prompt.includes("Wait for cancellation"))
      await new Promise(() => setInterval(() => {}, 1000));
    if (prompt.includes("Only style inputs")) {
      write({
        type: "result",
        subtype: "success",
        result: JSON.stringify({
          name: "No match",
          rules: [{ component: "inputs", style: { color: "#000000" } }],
        }),
        session_id,
      });
      process.exit(0);
    }
    if (prompt.includes("darker"))
      assert(prompt.includes('"background-color":"#aaddff"'));
  }
  const reply = theme
    ? JSON.stringify({
        name: "Twitter Retro",
        rules: [
          {
            component: "header",
            style: {
              "background-color": prompt.includes("darker")
                ? "#335577"
                : "#aaddff",
            },
          },
          { component: "navigation", style: { padding: 10 } },
          { component: "timeline", style: { "max-width": 640 } },
          { component: "posts", style: { "background-color": "#ffeedd" } },
          { component: "text", style: { "font-family": "classic" } },
          { component: "buttons", style: { "border-radius": 20 } },
          { component: "logo", style: { icon: "bird" } },
          { component: "grok", style: { display: "none" } },
          { component: "premium", style: { display: "none" } },
        ],
      })
    : builder
      ? JSON.stringify(
          prompt.includes("Hide heading")
            ? { name: "Hide heading", actions: [{ kind: "hide" }] }
            : prompt.includes("unsafe")
              ? { name: "Bad", actions: [{ kind: "code", value: "alert(1)" }] }
              : {
                  name: "Product controls",
                  actions: [
                    {
                      kind: "background",
                      value: prompt.includes("green") ? "#aaffcc" : "#ffeeaa",
                    },
                    { kind: "dismiss", value: "Dismiss" },
                  ],
                },
        )
      : resume
        ? "Resumed conversation"
        : "Hello 🌊";
  write({
    type: "stream_event",
    event: { delta: { type: "text_delta", text: reply } },
  });
  if (prompt === "Wait") setInterval(() => {}, 1000);
  else {
    write({ type: "assistant", message: { content: [{ text: reply }] } });
    write({ type: "result", subtype: "success", result: reply, session_id });
  }
}
