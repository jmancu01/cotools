import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test, type TestContext } from "node:test";
import { complete } from "../extension/ai.js";

const messages = [{ role: "user", content: "Make a button" }];
const system = "Write a tool";
const openai = { provider: "openai", apiModel: "test", apiKey: "fake" };

function stub(t: TestContext, key: string, value: unknown) {
  const old = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, key, old);
    else Reflect.deleteProperty(globalThis, key);
  });
}

test("The builder streams compatible API text and rejects a truncated, filtered or disconnected answer", async (t) => {
  let reason = "stop";
  stub(t, "fetch", async () => {
    const event = (choice: object) =>
      "data: " +
      JSON.stringify({ id: "m", choices: [{ index: 0, ...choice }] }) +
      "\n\n";
    let body =
      event({ delta: { role: "assistant", content: "<button>" } }) +
      event({ delta: { content: "Save</button>" } });
    if (reason)
      body += event({ delta: {}, finish_reason: reason }) + "data: [DONE]\n\n";
    return new Response(body, {
      headers: { "content-type": "text/event-stream" },
    });
  });
  const chunks: string[] = [];
  const run = () =>
    complete(openai, system, messages, {
      onEvent: (event: { type: string; text: string }) => {
        if (event.type === "text") chunks.push(event.text);
      },
    });
  assert.equal(await run(), "<button>Save</button>");
  assert.deepEqual(chunks, ["<button>", "Save</button>"]);
  reason = "length";
  await assert.rejects(run(), /cut off/);
  reason = "content_filter";
  await assert.rejects(run(), /declined/);
  reason = "";
  await assert.rejects(run(), /finish/i);
});

test(
  "The Chrome model receives the history, releases its session and stops a pending read",
  { timeout: 5000 },
  async (t) => {
    let pending = false,
      destroyed = 0;
    const abort = new AbortController();
    stub(t, "LanguageModel", {
      availability: async () => "available",
      async create({ initialPrompts }: { initialPrompts: unknown[] }) {
        assert.deepEqual(initialPrompts, [{ role: "system", content: system }]);
        return {
          destroy() {
            destroyed++;
          },
          promptStreaming(input: string) {
            assert.equal(input, "Make a button");
            return new ReadableStream({
              start(controller) {
                controller.enqueue("Ready");
                if (!pending) controller.close();
              },
            });
          },
        };
      },
    });
    const settings = { provider: "builtin" };
    assert.equal(await complete(settings, system, messages), "Ready");
    assert.equal(destroyed, 1);
    pending = true;
    await assert.rejects(
      complete(settings, system, messages, {
        signal: abort.signal,
        onEvent: () => abort.abort(),
      }),
      { name: "AbortError" },
    );
    assert.equal(destroyed, 2);
  },
);

test("Restricted native streams reject old hosts and never return partial HTML after a disconnect", async (t) => {
  let old = true;
  stub(t, "chrome", {
    runtime: {
      connectNative() {
        const events = new EventEmitter();
        return {
          onMessage: { addListener: events.on.bind(events, "message") },
          onDisconnect: { addListener: events.on.bind(events, "disconnect") },
          disconnect() {},
          postMessage() {
            if (old)
              events.emit("message", {
                type: "error",
                message: "Invalid request.",
              });
            else {
              events.emit("message", {
                type: "text",
                text: "<button>Save</button>",
              });
              events.emit("disconnect");
            }
          },
        };
      },
    },
  });
  const run = () =>
    complete({ native: true, provider: "claude-code" }, system, messages);
  await assert.rejects(run(), {
    offline: true,
    old: true,
    message: /Update the Tansy connector/,
  });
  old = false;
  await assert.rejects(run(), { offline: true });
});
