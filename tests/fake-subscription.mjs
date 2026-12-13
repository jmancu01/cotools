#!/usr/bin/env node
// Codex subscription, account management and text generation for host integration tests.
import assert from "node:assert/strict";
import { basename } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";

const args = process.argv.slice(2);
const account = process.env.CODEX_HOME
  ? basename(process.env.CODEX_HOME)
  : "codex";
const write = (event) => console.log(JSON.stringify(event));
assert(!process.env.OPENAI_API_KEY && !process.env.ANTHROPIC_API_KEY);
if (args[0] === "--version") console.log("fake subscription");
else if (args[0] === "login" || args[0] === "logout") {
  console.error("secret auth details");
  if (args[1] !== "status") assert.equal(account, "codex-2");
} else if (args[0] === "app-server") {
  const accountInfo = {
    type: "chatgpt",
    email: account + "@example.com",
    planType: "plus",
    token: "secret",
  };
  for await (const raw of createInterface({ input: process.stdin })) {
    const { id, method } = JSON.parse(raw);
    if (method === "initialize") write({ id, result: {} });
    if (method === "account/read")
      write({ id, result: { account: accountInfo } });
    if (method === "model/list")
      write({
        id,
        result: {
          data: [
            { model: "gpt-test", displayName: "GPT-test", isDefault: true },
            { model: "hidden", displayName: "hidden", hidden: true },
          ],
        },
      });
  }
} else {
  assert.equal(args[0], "exec");
  const input = await text(process.stdin);
  if (args.includes("--ephemeral")) {
    assert(args.includes("read-only") && args.includes("--ignore-user-config"));
    assert(!args.includes("--dangerously-bypass-approvals-and-sandbox"));
    assert(!args.some((arg) => arg.includes("mcp_servers")));
    write({ type: "turn.started" });
    write({
      type: "item.completed",
      item: { type: "reasoning", text: "secret" },
    });
    write({
      type: "item.completed",
      item: { type: "agent_message", text: account + " " + input },
    });
  } else {
    assert.equal(args[args.indexOf("--model") + 1], "gpt-test");
    write({
      type: "thread.started",
      thread_id: "12345678-abcd-abcd-abcd-123456789012",
    });
    write({
      type: "item.completed",
      item: { type: "agent_message", text: account },
    });
  }
  write({ type: "turn.completed" });
}
