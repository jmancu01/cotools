import assert from "node:assert/strict";
import test from "node:test";
import {
  initial,
  normalize,
  reducer,
  type Chat,
} from "../entrypoints/sidepanel/state";
import { mergeHistory } from "../entrypoints/sidepanel/history";

test("A browser chat keeps its CLI session and app when switching to a builder and back", () => {
  const chats = normalize([
    {
      id: "original",
      provider: "claude",
      sessionId: "session",
      appId: "app",
      messages: [{ role: "assistant", text: "Saved" }],
    },
  ]);
  let state = reducer(
    { ...initial, chats, active: "original" },
    { type: "open", access: "restricted" },
  );
  state = reducer(state, { type: "start", id: "new", prompt: "A clock" });
  state = reducer(state, { type: "link", id: "new", key: "clock" });
  state = reducer(state, {
    type: "reply",
    id: "new",
    text: "Ready",
  });
  state = reducer(state, { type: "done" });
  assert.equal(state.chats[0]?.sessionId, undefined);
  assert.deepEqual(state.chats[0]?.appKeys, ["clock"]);
  state = reducer(
    { ...state, chats: normalize(JSON.parse(JSON.stringify(state.chats))) },
    { type: "open", id: "original" },
  );
  assert.equal(state.access, "full");
  assert.equal(state.chats[1]?.sessionId, "session");
  assert.deepEqual(state.chats[1]?.appKeys, ["site::app"]);
  assert.deepEqual(
    state.chats[1]?.messages[0]?.role === "assistant" &&
      state.chats[1].messages[0].parts,
    [{ kind: "text", text: "Saved" }],
  );
  state = reducer(state, { type: "open", id: "new" });
  assert.equal(state.access, "restricted");
  assert.equal(state.chats[0]?.appKeys[0], "clock");
});

test("Retry replaces just the failed builder turn", () => {
  const start = { type: "start", id: "test", prompt: "Prompt" } as const;
  let state = reducer({ ...initial, access: "restricted" }, start);
  state = reducer(state, { type: "error", message: "offline" });
  state = reducer(state, { ...start, retry: true });
  assert.deepEqual(state.chats[0]?.messages, [
    { role: "user", text: "Prompt" },
    { role: "assistant", parts: [] },
  ]);
  assert.equal(reducer(state, { type: "clear" }), state);
  // A new chat can start while this one works.
  const opened = reducer(state, { type: "open", access: "full" });
  assert.equal(opened.active, undefined);
  assert.deepEqual(opened.running, state.running);
});

test("API chats stay in the builder. Browser restores the user's native account", () => {
  const api = reducer(initial, {
    type: "provider",
    provider: "codex",
    api: "openai",
  });
  assert.equal(api.access, "restricted");
  const browser = reducer(api, {
    type: "open",
    access: "full",
    native: { provider: "claude", account: "claude-2" },
  });
  assert.equal(browser.api, undefined);
  assert.equal(browser.provider, "claude");
  assert.equal(browser.account, "claude-2");
  assert.equal(browser.status, "connecting");
});

test("A window's chat edit preserves independent adds, deletions and edits from other windows", () => {
  const chat = (id: string, updatedAt: number): Chat => ({
    id,
    title: id,
    access: "full",
    appKeys: [],
    updatedAt,
    messages: [],
    provider: "codex",
  });
  const first = chat("a", 1),
    second = chat("b", 2),
    removed = chat("removed", 3);
  const newer = chat("b", 5),
    another = chat("another", 6),
    edited = chat("a", 7);
  assert.deepEqual(
    mergeHistory(
      [another, newer, first],
      [removed, second, first],
      [edited, removed, second],
    ),
    [edited, another, newer],
  );
  assert.deepEqual(mergeHistory([another, first], [first], []), [another]);
});

test("A native HTML preview retains its CLI session, site link and streamed reply", () => {
  let state = reducer(
    { ...initial, draftApp: "site::site" },
    {
      type: "start",
      id: "mixed",
      prompt: "Add a panel clock",
    },
  );
  state = reducer(state, { type: "session", id: "session" });
  state = reducer(state, { type: "delta", text: "Here " });
  state = reducer(state, { type: "link", id: "mixed", key: "clock" });
  state = reducer(state, { type: "delta", text: "it is." });
  const [chat] = normalize(JSON.parse(JSON.stringify(state.chats)));
  assert.equal(chat?.access, "full");
  assert.equal(chat?.sessionId, "session");
  assert.deepEqual(chat?.appKeys, ["clock", "site::site"]);
  const message = chat?.messages.at(-1);
  assert(message?.role === "assistant");
  assert.equal(message.previewId, "clock");
  assert.deepEqual(message.parts, [{ kind: "text", text: "Here it is." }]);
  const detached = reducer(state, { type: "unlink", key: "clock" });
  assert.deepEqual(detached.chats[0]?.appKeys, ["site::site"]);
  assert.equal(detached.chats[0]?.messages.length, 2);
});

test("Legacy HTML and API chats stay restricted when reopened", () => {
  for (const legacy of [
    { toolId: "app" },
    { mode: "tool" },
    { api: "openai", mode: "agent" },
  ]) {
    const chats = normalize([{ ...legacy, id: "legacy", messages: [] }]);
    const restored = reducer(
      { ...initial, chats },
      { type: "open", id: "legacy" },
    );
    assert.equal(restored.access, "restricted");
  }
});

test("Opening an app focuses the right record in a shared chat without granting access to another app", () => {
  const chats = normalize([
    {
      id: "shared",
      mode: "agent",
      sessionId: "cli",
      appId: "same",
      toolId: "same",
      messages: [],
    },
  ]);
  const opened = reducer(
    { ...initial, chats },
    { type: "open", id: "shared", key: "site::same" },
  );
  assert.deepEqual(opened.chats[0]?.appKeys, ["site::same", "same"]);
  assert.equal(opened.chats[0]?.sessionId, "cli");
  assert.equal(opened.access, "full");
  const again = reducer(opened, {
    type: "open",
    id: "shared",
    key: "unrelated",
  });
  assert.deepEqual(again.chats[0]?.appKeys, ["site::same", "same"]);
  const restored = reducer(again, { type: "open", id: "shared", key: "same" });
  assert.deepEqual(restored.chats[0]?.appKeys, ["same", "site::same"]);
});

test("two chats work at once and each keeps its own reply", () => {
  let state = reducer(initial, { type: "start", id: "a", prompt: "A" });
  state = reducer({ ...state, active: undefined }, { type: "start", id: "b", prompt: "B" });
  state = reducer(state, { type: "delta", chat: "a", text: "for a" });
  state = reducer(state, { type: "delta", chat: "b", text: "for b" });
  const reply = (id: string) => {
    const last = state.chats.find((c) => c.id === id)?.messages.at(-1);
    return last?.role === "assistant" ? last : undefined;
  };
  assert.deepEqual(reply("a")?.parts, [{ kind: "text", text: "for a" }]);
  assert.deepEqual(reply("b")?.parts, [{ kind: "text", text: "for b" }]);
  // The panel's own connection failing touches neither turn.
  state = reducer(state, { type: "error", chat: "", message: "signed out" });
  assert.deepEqual(state.running, ["a", "b"]);
  state = reducer(state, { type: "offline", chat: "a" });
  assert.deepEqual(state.running, ["b"]);
  assert.ok(reply("a")?.failed);
  assert.equal(reply("b")?.failed, undefined);
  // A follow-up sent off screen leaves the view where it is.
  state = reducer({ ...state, active: "b" }, { type: "start", id: "a", prompt: "More", background: true });
  assert.equal(state.active, "b");
  assert.deepEqual(state.running, ["b", "a"]);
  // Working chats survive Remove and Clear.
  assert.equal(reducer(state, { type: "remove", id: "a" }), state);
  assert.equal(reducer(state, { type: "clear" }).chats.length, 2);
});
