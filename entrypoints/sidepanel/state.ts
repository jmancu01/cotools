import type { Event, Provider } from "../../shared/protocol";

export type Chat = {
  id: string;
  provider?: Provider;
  sessionId?: string;
  messages: { role: "user" | "assistant"; text: string }[];
};
export type State = {
  mode?: "ask" | "build";
  provider: Provider;
  chats: Chat[];
  active?: string;
  busy: boolean;
  status: "connecting" | "ready" | "offline";
  version?: string;
  error?: string;
};
export const initial: State = {
  provider: "claude",
  chats: [],
  busy: false,
  status: "connecting",
};
type Action =
  | Event
  | { type: "select"; id?: string; provider?: Provider }
  | { type: "remove"; id: string }
  | { type: "start"; id: string; prompt: string }
  | { type: "connecting" | "offline" };

export function reducer(state: State, action: Action): State {
  const chat = state.chats.find((c) => c.id === state.active);
  function update(next: Chat) {
    // Keep a bounded local preview. Claude Code manages the full session.
    const messages = next.messages.slice(-40);
    while (
      messages.length > 2 &&
      messages.reduce((n, m) => n + m.text.length, 0) > 160000
    )
      messages.splice(0, 2);
    return [
      { ...next, messages },
      ...state.chats.filter((c) => c.id !== next.id),
    ].slice(0, 10);
  }
  switch (action.type) {
    case "connecting":
      return { ...state, status: "connecting", error: undefined };
    case "offline":
      return {
        ...state,
        busy: false,
        status: "offline",
        error:
          "Bridge disconnected. Run npm run setup in the Cotools folder, then reconnect.",
      };
    case "status":
      return {
        ...state,
        version: action.version,
        status: action.signedIn ? "ready" : "offline",
        error: action.signedIn
          ? undefined
          : action.provider === "codex"
            ? "Run codex login in Terminal, then reconnect."
            : "Sign in with claude auth login in Terminal, then reconnect.",
      };
    case "select": {
      const provider = action.id
        ? (state.chats.find((c) => c.id === action.id)?.provider ?? "claude")
        : (action.provider ?? state.provider);
      return {
        ...state,
        active: action.id,
        provider,
        status: provider !== state.provider ? "connecting" : state.status,
        error:
          provider !== state.provider || state.status === "ready"
            ? undefined
            : state.error,
      };
    }
    case "remove":
      return {
        ...state,
        chats: state.chats.filter((c) => c.id !== action.id),
        active: state.active === action.id ? undefined : state.active,
      };
    case "start":
      return {
        ...state,
        busy: true,
        active: action.id,
        error: undefined,
        chats: update({
          id: action.id,
          provider: state.provider,
          sessionId: chat?.sessionId,
          messages: [
            ...(chat?.messages ?? []),
            { role: "user", text: action.prompt },
            { role: "assistant", text: "" },
          ],
        }),
      };
    case "session":
      return chat
        ? { ...state, chats: update({ ...chat, sessionId: action.id }) }
        : state;
    case "delta": {
      const last = chat?.messages.at(-1);
      if (!chat || !last || !state.busy) return state;
      return {
        ...state,
        chats: update({
          ...chat,
          messages: [
            ...chat.messages.slice(0, -1),
            { ...last, text: last.text + action.text },
          ],
        }),
      };
    }
    case "done":
    case "cancelled":
      return { ...state, busy: false };
    case "error":
      return {
        ...state,
        busy: false,
        status: state.status === "connecting" ? "offline" : state.status,
        error: action.message,
      };
  }
}
