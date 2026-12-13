import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { chat, detect } from "../host/codex";
import { decode } from "../host/framing";
import { parseRequest, type Event, type Request } from "../shared/protocol";

const binary = resolve("tests/fake-codex.mjs");
const origin = "chrome-extension://test/";
test("Provider names are optional and restricted to the two installed integrations", () => {
  assert.deepEqual(parseRequest({ type: "status" }), { type: "status" });
  assert.deepEqual(parseRequest({ type: "status", provider: "codex" }), {
    type: "status",
    provider: "codex",
  });
  for (const provider of ["invalid", null, 1, ["codex"]]) {
    assert.throws(() => parseRequest({ type: "status", provider }));
    assert.throws(() =>
      parseRequest({ type: "send", provider, prompt: "hello" }),
    );
  }
});

test("Codex status never exposes account details", async () => {
  assert.deepEqual(await detect(binary), {
    type: "status",
    provider: "codex",
    version: "codex-cli test",
    signedIn: true,
  });
  process.env.COTOOLS_SIGNED_OUT = "1";
  try {
    assert.deepEqual(await detect(binary), {
      type: "status",
      provider: "codex",
      version: "codex-cli test",
      signedIn: false,
    });
  } finally {
    delete process.env.COTOOLS_SIGNED_OUT;
  }
});

test("Codex forwards one final result for generation, then resumes by UUID", async () => {
  const events: Event[] = [];
  const prompt = JSON.stringify({ name: "Bold", actions: [{ kind: "bold" }] });
  const run = (sessionId?: string) =>
    chat(
      binary,
      { type: "send", provider: "codex", prompt, sessionId },
      (e) => events.push(e),
      AbortSignal.timeout(5000),
    );
  await run();
  const session = events.shift();
  assert(session?.type === "session");
  await run(session.id);
  assert.deepEqual(events, [
    { type: "delta", text: prompt },
    { type: "delta", text: "Resumed" },
  ]);
});

test("Codex rejects a failed turn and a resumed session with a mismatched ID", async () => {
  for (const prompt of ["Fail", "Mismatch"])
    await assert.rejects(
      chat(
        binary,
        { type: "send", provider: "codex", prompt, sessionId: randomUUID() },
        () => {},
        AbortSignal.timeout(5000),
      ),
    );
});

test(
  "Native bridge gates sends by provider, cancels Codex, and still accepts legacy Claude requests",
  { timeout: 8000 },
  async (t) => {
    const child = spawn(process.execPath, [
      "dist/host.mjs",
      resolve("tests/fake-claude.mjs"),
      binary,
      origin,
      origin,
    ]);
    t.after(() => {
      if (child.exitCode === null) child.kill();
    });
    const messages = decode(child.stdout);
    async function send(value: Request) {
      const buffer = Buffer.from(JSON.stringify(value));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(buffer.length);
      child.stdin.write(Buffer.concat([header, buffer]));
      return (await messages.next()).value as Event;
    }
    const first = await send({ type: "status" });
    assert(first.type === "status" && first.provider === "claude");
    assert.equal(
      (await send({ type: "send", provider: "codex", prompt: "Wait" })).type,
      "error",
    );
    const status = await send({ type: "status", provider: "codex" });
    assert(
      status.type === "status" &&
        status.signedIn &&
        status.provider === "codex",
    );
    assert.equal(
      (await send({ type: "send", provider: "codex", prompt: "Wait" })).type,
      "session",
    );
    assert.equal((await send({ type: "cancel" })).type, "cancelled");
    assert.equal((await send({ type: "send", prompt: "Hello" })).type, "error");
    assert.equal(
      (await send({ type: "send", provider: "codex", prompt: "--help" })).type,
      "session",
    );
    assert.deepEqual((await messages.next()).value, {
      type: "delta",
      text: "--help",
    });
    assert.deepEqual((await messages.next()).value, { type: "done" });
    const closed = once(child, "close");
    child.stdin.end();
    await messages.next();
    assert.equal((await closed)[0], 0);
  },
);

test(
  "A Codex-only launcher reports a missing Claude CLI and can still connect to Codex",
  { timeout: 8000 },
  async (t) => {
    const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(resolve(tmpdir(), "cotools-test-"));
    const manifest = resolve(dir, "com.cotools.bridge.json");
    const { install } = await import(resolve("scripts/install.mjs"));
    const config = {
      support: resolve(dir, "A user's bridge"),
      hosts: dir,
      codex: binary,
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
      const body = Buffer.from(JSON.stringify({ type: "status", provider }));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.length);
      child.stdin.write(Buffer.concat([header, body]));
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
