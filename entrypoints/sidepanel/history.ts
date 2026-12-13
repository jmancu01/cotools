import { normalize, type Chat } from "./state";

// A separate side panel can be open in each window. Write only the records
// changed here, preserving unrelated chats and removals in other windows.
export function mergeHistory(stored: Chat[], before: Chat[], after: Chat[]) {
  const previous = new Map(before.map((c) => [c.id, c]));
  const kept = new Set(after.map((c) => c.id));
  const result = new Map(
    stored
      .filter((c) => !previous.has(c.id) || kept.has(c.id))
      .map((c) => [c.id, c]),
  );
  for (const chat of after) {
    if (previous.get(chat.id) !== chat) result.set(chat.id, chat);
  }
  return [...result.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function historyWriter(saved: Chat[]) {
  let before = saved;
  return (chats: Chat[]) =>
    navigator.locks.request("cotools-history", async () => {
      if (chats === before) return;
      const stored = await browser.storage.local.get("chats");
      await browser.storage.local.set({
        chats: mergeHistory(normalize(stored.chats), before, chats),
      });
      before = chats;
    });
}
