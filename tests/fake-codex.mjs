#!/usr/bin/env node
import { text } from "node:stream/consumers";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const args = process.argv.slice(2);
function write(event) {
  console.log(JSON.stringify(event));
}
if (args[0] === "--version") console.log("codex-cli test");
else if (args[0] === "login") {
  assert.deepEqual(args, ["login", "status"]);
  console.error("Private account details");
  process.exitCode = process.env.COTOOLS_SIGNED_OUT ? 1 : 0;
} else {
  assert.equal(args[0], "exec");
  assert.equal(args.at(-1), "-");
  assert(
    args.includes("--json") &&
      args.includes("--ignore-user-config") &&
      args.includes("--ignore-rules"),
  );
  assert.equal(args[args.indexOf("--sandbox") + 1], "read-only");
  assert(args.includes('approval_policy="never"'));
  for (const tool of [
    "hooks",
    "shell_tool",
    "plugins",
    "view_image",
    "multi_agent",
  ]) {
    assert.equal(args[args.indexOf(tool) - 1], "--disable");
  }
  const prompt = (await text(process.stdin)).replace(
    /^Answer briefly[^\n]*\n\n/,
    "",
  );
  assert(!args.includes(prompt));
  const resume = args.indexOf("resume");
  const thread_id = resume < 0 ? randomUUID() : args[resume + 1];
  write({
    type: "thread.started",
    thread_id: prompt === "Mismatch" ? randomUUID() : thread_id,
  });
  write({ type: "turn.started" });
  write({
    type: "item.completed",
    item: { type: "reasoning", text: "Private reasoning" },
  });
  write({
    type: "item.completed",
    item: { type: "agent_message", phase: "commentary", text: "Progress" },
  });
  if (prompt === "Wait") setInterval(() => {}, 1000);
  else if (prompt === "Fail")
    write({ type: "turn.failed", error: { message: "private" } });
  else {
    write({
      type: "item.completed",
      item: {
        type: "agent_message",
        phase: "final_answer",
        text: prompt.startsWith("Design one Cotools site theme.")
          ? JSON.stringify({
              name: "Codex theme",
              rules: [
                {
                  component: "header",
                  style: { "background-color": "#11cc44" },
                },
              ],
            })
          : resume < 0
            ? prompt
            : "Resumed",
      },
    });
    write({ type: "turn.completed" });
  }
}
