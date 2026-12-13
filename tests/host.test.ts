import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { decode, encode } from "../host/framing";
import * as claude from "../host/claude";
import * as codex from "../host/codex";
import { parseRequest, type Event, type Request } from "../shared/protocol";

const fakeClaude = resolve("tests/fake-claude.mjs");
const fakeCodex = resolve("tests/fake-codex.mjs");
const origin = "chrome-extension://test/";
// The MCP server is unused here, so any command will do.
const mcp = { command: process.execPath, args: ["build/host/mcp.mjs"], env: {} };

test("Native Messaging handles split UTF-8 frames and coalesced frames", async () => {
  const data = [
    { type: "delta", text: "Hello 🛠" },
    { type: "done" },
  ] satisfies Event[];
  const bytes = Buffer.concat(data.map(encode));
  for (let split = 1; split < bytes.length; split++) {
    const input = async function* () {
      yield bytes.subarray(0, split);
      yield bytes.subarray(split);
    };
    assert.deepEqual(await Array.fromAsync(decode(input())), data);
  }
});

test("Reject invalid framing and excessive length before buffering a body", async () => {
  for (const chunk of [
    Buffer.alloc(4),
    Buffer.from([1, 0, 0, 0]),
    Buffer.from([1, 0, 0, 0, 0]),
    Buffer.alloc(4, 255),
  ]) {
    const input = async function* () {
      yield chunk;
    };
    await assert.rejects(Array.fromAsync(decode(input())));
  }
});

test("Requests are parsed into known shapes", () => {
  for (const invalid of [
    null,
    {},
    { type: "shell" },
    { type: "send", prompt: " " },
    { type: "send", prompt: "hello", sessionId: "--help" },
    { type: "send", prompt: "hello", provider: "other" },
    { type: "toolResult", id: "1", content: [{ type: "video" }] },
  ])
    assert.throws(() => parseRequest(invalid));
  assert.deepEqual(
    parseRequest({ type: "send", prompt: "--help", system: "S", extra: 1 }),
    {
      type: "send",
      prompt: "--help",
      system: "S",
      sessionId: undefined,
    },
  );
  assert.deepEqual(
    parseRequest({
      type: "toolResult",
      id: "1",
      content: [{ type: "image", data: "AA==", mimeType: "image/png" }],
    }),
    {
      type: "toolResult",
      id: "1",
      content: [{ type: "image", data: "AA==", mimeType: "image/png" }],
      isError: false,
    },
  );
});

test("Reject a mismatched origin before invoking the CLI", () => {
  const result = spawnSync(process.execPath, [
    "build/host/main.mjs",
    fakeClaude,
    "",
    "expected",
    "other",
  ]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout.length, 0);
});

test("Detection filters account details", async () => {
  assert.deepEqual(await claude.detect(fakeClaude), {
    type: "status",
    provider: "claude",
    version: "Test CLI",
    signedIn: true,
  });
  assert.deepEqual(await codex.detect(fakeCodex), {
    type: "status",
    provider: "codex",
    version: "codex-cli test",
    signedIn: true,
  });
  process.env.TANSY_SIGNED_OUT = "1";
  try {
    assert.equal(
      ((await codex.detect(fakeCodex)) as { signedIn: boolean }).signedIn,
      false,
    );
  } finally {
    delete process.env.TANSY_SIGNED_OUT;
  }
});

test("Both CLIs stream a reply, then resume with the same ID", async () => {
  for (const provider of [claude, codex]) {
    const binary = provider === claude ? fakeClaude : fakeCodex;
    const events: Event[] = [];
    const run = (sessionId?: string) =>
      provider.chat(
        binary,
        { type: "send", prompt: "Hi", system: "You are Tansy", sessionId },
        (e) => events.push(e),
        AbortSignal.timeout(5000),
        mcp,
      );
    await run();
    const session = events.shift();
    assert(session?.type === "session");
    await run(session.id);
    assert.deepEqual(
      events.filter((e) => e.type === "delta").map((e) => e.text),
      provider === claude
        ? ["Hello 🌊", "Resumed conversation"]
        : ["You are Tansy\n\nHi", "Resumed"],
    );
  }
});

test("Failures carry the CLI's own error", async () => {
  await assert.rejects(
    claude.chat(
      fakeClaude,
      { type: "send", prompt: "Fail" },
      () => {},
      AbortSignal.timeout(5000),
      mcp,
    ),
    /Fake failure detail/,
  );
  await assert.rejects(
    codex.chat(
      fakeCodex,
      { type: "send", prompt: "Fail" },
      () => {},
      AbortSignal.timeout(5000),
      mcp,
    ),
    /Fake Codex failure/,
  );
  await assert.rejects(
    codex.chat(
      fakeCodex,
      { type: "send", prompt: "Mismatch", sessionId: crypto.randomUUID() },
      () => {},
      AbortSignal.timeout(5000),
      mcp,
    ),
  );
});

test("Abort stops a pending CLI process", { timeout: 5000 }, async () => {
  const controller = new AbortController();
  await claude.chat(
    fakeClaude,
    { type: "send", prompt: "Wait" },
    (e) => {
      if (e.type === "delta") controller.abort();
    },
    controller.signal,
    mcp,
  );
  assert(controller.signal.aborted);
});

function host(claudePath: string, codexPath: string) {
  const child = spawn(process.execPath, [
    "build/host/main.mjs",
    claudePath,
    codexPath,
    origin,
    origin,
  ]);
  const messages = decode(child.stdout);
  return {
    child,
    post(value: Request) {
      child.stdin.write(encode(value as unknown as Event));
    },
    async next() {
      return (await messages.next()).value as Event;
    },
  };
}

test(
  "The agent's browser tool calls reach the side panel and its answers return",
  { timeout: 10000 },
  async (t) => {
    for (const [provider, prompt] of [
      ["claude", "Use the browser"],
      ["codex", "Codex tools"],
    ] as const) {
      const bridge = host(fakeClaude, fakeCodex);
      t.after(() => bridge.child.kill());
      bridge.post({ type: "send", provider, prompt });
      const seen: Event[] = [];
      for (;;) {
        const event = await bridge.next();
        seen.push(event);
        if (event.type === "tool") {
          assert.equal(event.name, "screenshot");
          bridge.post({
            type: "toolResult",
            id: event.id,
            content: [
              { type: "image", data: "AAAA", mimeType: "image/jpeg" },
              { type: "text", text: "Page title" },
            ],
          });
        }
        if (event.type === "done" || event.type === "error") break;
      }
      assert.equal(seen.at(-1)?.type, "done", JSON.stringify(seen));
      assert(
        seen.some((e) => e.type === "activity" && /screenshot/.test(e.name)),
      );
      const reply = seen
        .filter((e) => e.type === "delta")
        .map((e) => e.text)
        .join("");
      assert.match(reply, /Page title/);
      if (provider === "codex") assert.match(reply, /image\/jpeg/);
      const closed = once(bridge.child, "close");
      bridge.child.stdin.end();
      assert.equal((await closed)[0], 0);
    }
  },
);

test(
  "Status runs during a turn, a second send is refused and cancel stops the turn",
  { timeout: 8000 },
  async (t) => {
    const bridge = host(fakeClaude, fakeCodex);
    t.after(() => bridge.child.kill());
    bridge.post({ type: "send", provider: "codex", prompt: "Wait" });
    assert.equal((await bridge.next()).type, "session");
    bridge.post({ type: "status", provider: "claude" });
    assert.equal((await bridge.next()).type, "status");
    bridge.post({ type: "send", prompt: "Hi" });
    assert.equal((await bridge.next()).type, "error");
    bridge.post({ type: "cancel" });
    assert.equal((await bridge.next()).type, "cancelled");
  },
);

test(
  "A Codex-only launcher reports a missing Claude CLI and can still connect to Codex",
  { timeout: 8000 },
  async (t) => {
    const dir = mkdtempSync(resolve(tmpdir(), "tansy-test-"));
    const manifest = resolve(dir, "com.tansy.bridge.json");
    const { install } = await import(resolve("scripts/install.mjs"));
    const config = {
      support: resolve(dir, "A user's bridge"),
      hosts: dir,
      codex: fakeCodex,
    };
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    install(config);
    const { path, allowed_origins } = JSON.parse(
      readFileSync(manifest, "utf8"),
    );
    const child = spawn(path, allowed_origins, {
      env: { PATH: "/usr/bin:/bin" },
    });
    t.after(() => {
      if (child.exitCode === null) child.kill();
    });
    const messages = decode(child.stdout);
    for (const provider of ["claude", "codex"]) {
      child.stdin.write(
        encode({ type: "status", provider } as unknown as Event),
      );
      const event = (await messages.next()).value as Event;
      if (provider === "claude") assert.equal(event.type, "error");
      else
        assert(
          event.type === "status" &&
            event.provider === "codex" &&
            event.signedIn,
        );
    }
    child.stdin.end();
    await messages.next();
    install({ ...config, uninstall: true });
  },
);
