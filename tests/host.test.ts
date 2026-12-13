import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { decode, encode } from "../host/framing";
import { detect, chat } from "../host/claude";
import { maxPrompt, parseRequest, type Event } from "../shared/protocol";

const fake = resolve("tests/fake-claude.mjs");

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

test("The bridge accepts chat messages only with valid session identifiers", () => {
  for (const invalid of [
    null,
    {},
    { type: "shell" },
    { type: "send", prompt: " " },
    { type: "send", prompt: "hello", sessionId: "--help" },
    { type: "send", prompt: "x".repeat(maxPrompt + 1) },
  ]) {
    assert.throws(() => parseRequest(invalid));
  }
  const prompt = "--help";
  assert.deepEqual(parseRequest({ type: "send", prompt, command: "unsafe" }), {
    type: "send",
    prompt,
    sessionId: undefined,
  });
});

test("Reject a mismatched origin before invoking the CLI", () => {
  const result = spawnSync(process.execPath, [
    "dist/host.mjs",
    fake,
    "",
    "expected",
    "other",
  ]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout.length, 0);
});

test("Detection filters account details", async () => {
  assert.deepEqual(await detect(fake), {
    type: "status",
    provider: "claude",
    version: "Test CLI",
    signedIn: true,
  });
});

test("Stream one copy of a response, then resume with the same ID", async () => {
  const events: Event[] = [];
  const run = (sessionId?: string) =>
    chat(
      fake,
      { type: "send", prompt: "hello", sessionId },
      (e) => events.push(e),
      new AbortController().signal,
    );
  await run();
  const session = events.shift();
  assert(session?.type === "session");
  await run(session.id);
  assert.deepEqual(events, [
    { type: "delta", text: "Hello 🌊" },
    { type: "delta", text: "Resumed conversation" },
  ]);
});

test("Abort stops a pending CLI process", { timeout: 5000 }, async () => {
  const controller = new AbortController();
  await chat(
    fake,
    { type: "send", prompt: "Wait" },
    (e) => {
      if (e.type === "delta") controller.abort();
    },
    controller.signal,
  );
  assert(controller.signal.aborted);
});
