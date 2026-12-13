import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once, EventEmitter } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test, type TestContext } from "node:test";
import {
  complete,
  decide,
  listAccounts,
  listConnectors,
  nativeStatus,
  signIn,
  signOut,
} from "../extension/ai.js";
import { decode, encode } from "../host/framing";
import {
  parseRequest,
  type AssistantEvent,
  type Request,
} from "../shared/protocol";

// Exercise the same extension API and framed host as Chrome, without touching real sign-ins.
function setup(t: TestContext, claude = resolve("test/fake-agent.mjs")) {
  const dir = mkdtempSync(resolve(tmpdir(), "cotools-assistant-"));
  const children = new Set<ReturnType<typeof spawn>>();
  const origin = "chrome-extension://test/";
  const requests: Request[] = [];
  const connectNative = (name: string) => {
    assert.equal(name, "com.cotools.bridge");
    const child = spawn(
      process.execPath,
      [
        "dist/main.mjs",
        claude,
        resolve("tests/fake-subscription.mjs"),
        origin,
        origin,
      ],
      {
        env: {
          HOME: dir,
          PATH: process.env.PATH,
          TOOLSMITH_ACCOUNTS: dir,
          OPENAI_API_KEY: "secret",
          ANTHROPIC_API_KEY: "secret",
        },
      },
    );
    children.add(child);
    const events = new EventEmitter();
    const close = once(child, "close");
    void (async () => {
      for await (const m of decode(child.stdout)) events.emit("message", m);
      await close;
      children.delete(child);
      events.emit("disconnect");
    })();
    return {
      onMessage: { addListener: events.on.bind(events, "message") },
      onDisconnect: { addListener: events.on.bind(events, "disconnect") },
      postMessage(message: Request) {
        requests.push(message);
        child.stdin.write(encode(message));
      },
      disconnect() {
        child.stdin.end();
      },
    };
  };
  Object.defineProperty(globalThis, "chrome", {
    value: { runtime: { connectNative } },
    configurable: true,
  });
  t.after(async () => {
    await Promise.all(
      [...children].map((child) => {
        const closed = once(child, "close");
        child.stdin?.end();
        return closed;
      }),
    );
    Reflect.deleteProperty(globalThis, "chrome");
    rmSync(dir, { recursive: true, force: true });
  });
  return { requests, dir, connectNative };
}

const settings = {
  native: true,
  provider: "claude-code",
  bridgeToken: "secret",
  apiKey: "secret",
};
const messages = [{ role: "user", content: "Hide the ad" }];

test(
  "A duplicate login cleans up only the new profile",
  { timeout: 10000 },
  async (t) => {
    const { dir } = setup(t);
    await assert.rejects(
      signIn(settings, "claude", undefined, undefined),
      /already connected/,
    );
    assert(!existsSync(resolve(dir, "claude-2")));
    await assert.rejects(signOut(settings, "claude"), /Only accounts/);
  },
);

test("An aborted default tool lookup never starts a CLI", async (t) => {
  const { requests } = setup(t);
  await assert.rejects(
    complete({}, "System", messages, { signal: AbortSignal.abort() }),
    { name: "AbortError" },
  );
  assert.deepEqual(requests, []);
});

test(
  "Native account discovery filters credentials and hidden models, including when paired for folder sync",
  { timeout: 10000 },
  async (t) => {
    const { requests } = setup(t);
    const [accounts] = await Promise.all([
      listAccounts(settings),
      listAccounts(settings),
    ]);
    assert.equal(requests.length, 1);
    assert.equal(accounts[0].email, "test@example.com");
    assert.equal(accounts[0].models.length, 3);
    assert.deepEqual(accounts[1].models, [
      { id: "gpt-test", name: "GPT-test", main: true },
    ]);
    assert(!JSON.stringify(accounts).includes("secret"));
    assert.equal(
      (await nativeStatus("claude", "claude", undefined)).signedIn,
      true,
    );
    assert.equal(
      (await listConnectors(settings, "claude"))[0].name,
      "claude.ai Notes",
    );
    assert.match(await complete(settings, "System", messages), /Hide the ad/);
    assert(!JSON.stringify(requests).includes("secret"));
  },
);

test(
  "A connector approval stays on its own native port, expires, and respects denial",
  { timeout: 10000 },
  async (t) => {
    setup(t);
    const run = async (allow: boolean) => {
      let id = "";
      const answer = await complete(settings, "System", messages, {
        connectors: ["claude.ai Notes"],
        onEvent(event: AssistantEvent) {
          if (event.type !== "approve") return;
          id = event.id;
          assert.equal(event.readOnly, true);
          assert.equal(event.tool, "search");
          void decide(settings, id, allow);
        },
      });
      assert(id);
      await assert.rejects(decide(settings, id, true), /expired/);
      return answer;
    };
    assert.deepEqual(await Promise.all([run(true), run(false)]), [
      "Your note says milk.",
      "I did not look.",
    ]);
  },
);

test(
  "Stopping a restricted reply aborts the pending connector and invalidates the approval",
  { timeout: 10000 },
  async (t) => {
    setup(t);
    const controller = new AbortController();
    let id = "";
    await assert.rejects(
      complete(settings, "System", messages, {
        connectors: ["claude.ai Notes"],
        signal: controller.signal,
        onEvent(event: AssistantEvent) {
          if (event.type === "approve") {
            id = event.id;
            controller.abort();
          }
        },
      }),
      { name: "AbortError" },
    );
    assert(id);
    await assert.rejects(decide(settings, id, true), /expired/);
  },
);

test(
  "Codex-only tk.ai, extra account sign-in, model selection and removal stay isolated",
  { timeout: 10000 },
  async (t) => {
    const { dir, connectNative } = setup(t, "");
    assert.equal(
      await complete({}, "System", messages),
      "codex System\n\n---\n\nHide the ad",
    );
    const id = await signIn({}, "codex", undefined, undefined);
    assert.equal(id, "codex-2");
    assert(existsSync(resolve(dir, id)));
    const events: AssistantEvent[] = [];
    const answer = await complete(
      { provider: "codex", account: id, model: "gpt-test" },
      "System",
      messages,
      { onEvent: (e: AssistantEvent) => events.push(e) },
    );
    assert.match(answer, /^codex-2 /);
    assert(!JSON.stringify(events).includes("secret"));
    const port = connectNative("com.cotools.bridge");
    const reply = new Promise((resolve) =>
      port.onMessage.addListener((event) => {
        if (event.type === "delta" || event.type === "error") resolve(event);
      }),
    );
    port.postMessage({
      type: "send",
      provider: "codex",
      account: id,
      model: "gpt-test",
      prompt: "Check account",
    });
    assert.deepEqual(await reply, { type: "delta", text: id });
    port.disconnect();
    await assert.rejects(signOut({}, "codex"), /Only accounts/);
    await signOut({}, id);
    assert(!existsSync(resolve(dir, id)));
    await assert.rejects(
      complete({ provider: "codex", account: id }, "System", messages),
      /no longer available/,
    );
  },
);

test("Native requests reject invalid accounts, model flags and malformed history", () => {
  for (const obj of [
    { type: "send", prompt: "Hi", account: "codex-2", provider: "claude" },
    { type: "send", prompt: "Hi", model: "--help" },
    { type: "signin", provider: "codex", account: "../codex" },
    { type: "connectors", account: "codex" },
    {
      type: "complete",
      provider: "claude",
      account: "claude",
      system: "",
      messages: [{ role: "admin", content: "" }],
    },
  ])
    assert.throws(() => parseRequest(obj));
});
