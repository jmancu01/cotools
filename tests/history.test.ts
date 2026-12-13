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
    { type: "open", mode: "tool" },
  );
  state = reducer(state, { type: "start", id: "new", prompt: "A clock" });
  state = reducer(state, {
    type: "built",
    id: "new",
    toolId: "clock",
    text: "Ready",
  });
  state = reducer(state, { type: "done" });
  assert.equal(state.chats[0]?.sessionId, undefined);
  assert.equal(state.chats[0]?.appId, undefined);
  state = reducer(
    { ...state, chats: normalize(JSON.parse(JSON.stringify(state.chats))) },
    { type: "open", id: "original" },
  );
  assert.equal(state.mode, "agent");
  assert.equal(state.chats[1]?.sessionId, "session");
  assert.equal(state.chats[1]?.appId, "app");
  assert.deepEqual(
    state.chats[1]?.messages[0]?.role === "assistant" &&
      state.chats[1].messages[0].parts,
    [{ kind: "text", text: "Saved" }],
  );
  state = reducer(state, { type: "open", id: "new" });
  assert.equal(state.mode, "tool");
  assert.equal(state.chats[0]?.toolId, "clock");
});

test("Retry replaces just the failed builder turn", () => {
  const start = { type: "start", id: "test", prompt: "Prompt" } as const;
  let state = reducer({ ...initial, mode: "tool" }, start);
  state = reducer(state, { type: "error", message: "offline" });
  state = reducer(state, { ...start, retry: true });
  assert.deepEqual(state.chats[0]?.messages, [
    { role: "user", text: "Prompt" },
    { role: "assistant", parts: [] },
  ]);
  assert.equal(reducer(state, { type: "clear" }), state);
  assert.equal(reducer(state, { type: "open", mode: "agent" }), state);
});

test("API chats stay in the builder. Browser restores the user's native account", () => {
  const api = reducer(initial, {
    type: "provider",
    provider: "codex",
    api: "openai",
  });
  assert.equal(api.mode, "tool");
  const browser = reducer(api, {
    type: "open",
    mode: "agent",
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
