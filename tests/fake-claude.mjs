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
  const prompt = await text(process.stdin);
  const resume = args.includes("--resume");
  const session_id = resume ? args[args.indexOf("--resume") + 1] : randomUUID();
  write({ type: "system", session_id });
  if (prompt === "Fail") process.exit(1);
  const builder = prompt.startsWith("Design one Cotools page tool.");
  if (builder) assert(!/SECRET_PRODUCT|shop.test|private-class/.test(prompt));
  const reply = builder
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
