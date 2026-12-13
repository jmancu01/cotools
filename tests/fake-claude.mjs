#!/usr/bin/env node
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { text } from "node:stream/consumers";
import { connectMcp, textOf } from "./mcp-client.mjs";

const args = process.argv.slice(2);
const write = (e) => console.log(JSON.stringify(e));
if (args[0] === "--version") {
  console.log("Test CLI");
} else if (args[0] === "auth") {
  write({ loggedIn: true, email: "never-forward-this@example.com" });
} else {
  assert(args.includes("--dangerously-skip-permissions"));
  assert(!args.includes("--restricted") && !args.includes("--tools"));
  const input = await text(process.stdin);
  const context =
    input.match(/^<cotools-context>[\s\S]*?<\/cotools-context>\n\n/)?.[0] ?? "";
  const prompt = input.slice(context.length);
  const resume = args.includes("--resume");
  const session_id = resume ? args[args.indexOf("--resume") + 1] : randomUUID();
  write({ type: "system", subtype: "init", session_id });
  if (prompt === "Fail") {
    console.error("Fake failure detail");
    process.exit(1);
  }
  let streamed = false;
  function say(reply) {
    write({
      type: "stream_event",
      event: { type: "content_block_start", content_block: { type: "text" } },
    });
    write({
      type: "stream_event",
      event: {
        delta: { type: "text_delta", text: (streamed ? "\n\n" : "") + reply },
      },
    });
    streamed = true;
  }
  let mcp;
  async function use(name, input = {}) {
    write({
      type: "assistant",
      message: {
        content: [{ type: "tool_use", name: "mcp__cotools__" + name, input }],
      },
    });
    mcp ??= await connectMcp(
      JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers.cotools,
    );
    return mcp.call(name, input);
  }
  let reply;
  if (prompt === "Use the browser") {
    reply = "Browser said: " + textOf(await use("screenshot"));
  } else if (prompt === "Hide shorts") {
    const system = args[args.indexOf("--append-system-prompt") + 1];
    assert(system.includes("save_app"));
    assert(context.includes("Active tab: http://127.0.0.1"));
    const shot = await use("screenshot");
    assert(!shot.isError, textOf(shot));
    assert(
      shot.content.some((p) => p.type === "image" && p.data.length > 1000),
    );
    say("Looking at the page.");
    const count = await use("run_js", {
      code: "document.querySelectorAll('.short').length",
    });
    assert.equal(textOf(count), "2");
    const broken = await use("run_js", { code: "return (" });
    assert(
      broken.isError && /SyntaxError/.test(textOf(broken)),
      textOf(broken),
    );
    const main = await use("run_js", {
      code: "return window.pageValue",
      world: "MAIN",
    });
    assert.equal(textOf(main), "42");
    const bad = await use("save_app", {
      name: "Bad",
      matches: ["http://127.0.0.1/*"],
      js: "if (",
    });
    assert(bad.isError && /does not parse/.test(textOf(bad)), textOf(bad));
    const saved = await use("save_app", {
      name: "No Shorts",
      matches: ["http://127.0.0.1/*"],
      css: ".short{display:none!important}",
      js: "document.body.dataset.cotools = 'on';",
    });
    assert(/Reloaded/.test(textOf(saved)), textOf(saved));
    assert(/No startup error/.test(textOf(saved)), textOf(saved));
    const check = await use("run_js", {
      code: "getComputedStyle(document.querySelector('.short')).display + ' ' + document.body.dataset.cotools",
    });
    reply = "Saved No Shorts. Verified: " + textOf(check);
  } else if (prompt === "Rename the app") {
    assert(context.includes('This chat is about the app "No Shorts"'));
    const apps = JSON.parse(textOf(await use("list_apps")));
    const result = await use("save_app", {
      id: apps[0].id,
      name: "No Shorts v2",
      reload: false,
    });
    assert(!result.isError, textOf(result));
    reply = "Renamed the app.";
  } else reply = resume ? "Resumed conversation" : "Hello 🌊";
  mcp?.close();
  say(reply);
  if (prompt === "Wait") setInterval(() => {}, 1000);
  else write({ type: "result", subtype: "success", result: reply, session_id });
}
