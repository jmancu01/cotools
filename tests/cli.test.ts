import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import { chat } from "../host/claude";
import type { Event } from "../shared/protocol";

test(
  "Installed Claude CLI streams and resumes against a local test API",
  { skip: !process.env.TANSY_TEST_CLI, timeout: 30000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "tansy-cli-"));
    const server = createServer(async (req, res) => {
      if (!req.url?.startsWith("/v1/messages")) {
        res.writeHead(404).end();
        return;
      }
      const request = JSON.parse(await text(req));
      const reply = JSON.stringify(request.messages).includes("bridge-answer")
        ? "resumed-answer"
        : "bridge-answer";
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const usage = { input_tokens: 10, output_tokens: 1 };
      const events = [
        {
          type: "message_start",
          message: {
            id: "msg_test",
            type: "message",
            role: "assistant",
            model: request.model,
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage,
          },
        },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: reply },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage,
        },
        { type: "message_stop" },
      ];
      for (const event of events)
        res.write(
          "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n",
        );
      res.end();
    });
    t.after(async () => {
      server.close();
      await rm(dir, { recursive: true, force: true });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address === "object");
    const binary = process.env.TANSY_TEST_CLI!;
    const previous = process.env;
    const cwd = process.cwd();
    process.chdir(dir);
    process.env = {
      HOME: dir,
      PATH: previous.PATH,
      CLAUDE_CONFIG_DIR: dir,
      ANTHROPIC_API_KEY: "local-test-only",
      ANTHROPIC_BASE_URL: "http://127.0.0.1:" + address.port,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    };
    try {
      const events: Event[] = [];
      const run = (sessionId?: string) =>
        chat(
          binary,
          { type: "send", prompt: "Test", sessionId },
          (e) => events.push(e),
          AbortSignal.timeout(12000),
          {
            command: process.execPath,
            args: [resolve("build/host/mcp.mjs")],
            env: {},
          },
        );
      await run();
      const session = events.find((e) => e.type === "session");
      assert(session);
      assert(
        events.some((e) => e.type === "delta" && e.text === "bridge-answer"),
      );
      await run(session.id);
      assert(
        events.some((e) => e.type === "delta" && e.text === "resumed-answer"),
      );
    } finally {
      process.chdir(cwd);
      process.env = previous;
    }
  },
);
