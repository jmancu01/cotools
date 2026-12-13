import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { chat } from "../host/codex";
import type { Event } from "../shared/protocol";

test(
  "Installed Codex CLI completes and resumes with an isolated loopback API",
  { skip: !process.env.COTOOLS_TEST_CODEX, timeout: 30000 },
  async (t) => {
    const codex = process.env.COTOOLS_TEST_CODEX!;
    const mcpServer = join(process.cwd(), "dist/mcp.mjs");
    const temp = await mkdtemp(join(tmpdir(), "cotools-codex-"));
    const home = join(temp, "home");
    await mkdir(home);
    const requests: string[][] = [];
    const server = createServer(async (req, res) => {
      if (!req.url?.includes("/responses")) {
        res.writeHead(404).end();
        return;
      }
      const data = JSON.parse(await text(req));
      requests.push(
        data.tools.map(
          (tool: { name?: string; type: string }) => tool.name ?? tool.type,
        ),
      );
      const reply = JSON.stringify(data.input).includes("answer-first")
        ? "answer-second"
        : "answer-first";
      const item = {
        id: "msg_test",
        type: "message",
        role: "assistant",
        phase: "final_answer",
        status: "completed",
        content: [{ type: "output_text", text: reply, annotations: [] }],
      };
      const response = {
        id: "resp_test",
        object: "response",
        created_at: 123,
        status: "completed",
        model: data.model,
        output: [item],
        usage: { input_tokens: 4, output_tokens: 3, total_tokens: 7 },
      };
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const event of [
        {
          type: "response.created",
          response: { ...response, status: "in_progress", output: [] },
        },
        {
          type: "response.output_item.added",
          output_index: 0,
          item: { ...item, status: "in_progress", content: [] },
        },
        {
          type: "response.output_text.delta",
          output_index: 0,
          content_index: 0,
          item_id: item.id,
          delta: reply,
        },
        { type: "response.output_item.done", output_index: 0, item },
        { type: "response.completed", response },
      ])
        res.write(
          "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n",
        );
      res.end();
    });
    t.after(async () => {
      server.close();
      await rm(temp, { recursive: true, force: true });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    assert(addr && typeof addr === "object");
    const original = process.env;
    const cwd = process.cwd();
    process.chdir(temp);
    const binary = join(temp, "test-codex");
    const url = "http://127.0.0.1:" + addr.port + "/v1";
    await writeFile(
      binary,
      `#!/bin/sh
exec "$TEST_CLI" -c 'model_provider="local_fixture"' -c 'model_providers.local_fixture={name="Local fixture",base_url="${url}",wire_api="responses",supports_websockets=false}' -c 'chatgpt_base_url="${url}"' -m gpt-5.4 "$@"
`,
      { mode: 0o700 },
    );
    process.env = {
      HOME: temp,
      PATH: original.PATH,
      CODEX_HOME: home,
      TEST_CLI: codex,
      HTTPS_PROXY: "http://127.0.0.1:1",
      NO_PROXY: "127.0.0.1",
    };
    try {
      const events: Event[] = [];
      async function run(sessionId?: string) {
        await chat(
          binary,
          { type: "send", provider: "codex", prompt: "Hello", sessionId },
          (event) => events.push(event),
          AbortSignal.timeout(12000),
          { command: process.execPath, args: [mcpServer], env: {} },
        );
      }
      await run();
      const session = events.shift();
      assert(session?.type === "session");
      await run(session.id);
      assert.deepEqual(events, [
        { type: "delta", text: "answer-first" },
        { type: "delta", text: "answer-second" },
      ]);
      assert.equal(requests.length, 2);
      // The Cotools browser tools reach the model through the MCP server.
      for (const tools of requests)
        assert(
          tools.some((name) => /cotools/.test(name)),
          JSON.stringify(tools),
        );
    } finally {
      process.env = original;
      process.chdir(cwd);
    }
  },
);
