import type { Event, Provider } from "../../shared/protocol";
import type { Picked } from "../../shared/inspection";

export type Mode = "agent" | "tool";
export type Selection = {
  provider: Provider;
  account?: string;
  model?: string;
  api?: "anthropic" | "openai" | "builtin";
};
export type Part =
  | { kind: "text"; text: string }
  | { kind: "tool"; name: string; detail?: string };
export type Message =
  | { role: "user"; text: string; picks?: Picked[] }
  | {
      role: "assistant";
      parts: Part[];
      failed?: string;
      toolId?: string;
      stopped?: boolean;
      fix?: string;
    };
export type Chat = Selection & {
  mode?: Mode;
  toolId?: string;
  id: string;
  appId?: string;
  sessionId?: string;
  title: string;
  updatedAt: number;
  messages: Message[];
};
export type State = Selection & {
  mode: Mode;
  draftTool?: string;
  chats: Chat[];
  // The chat on screen, or undefined for a new chat scoped to draftApp.
  active?: string;
  draftApp?: string;
  // The chat that receives the running turn.
  running?: string;
  status: "connecting" | "ready" | "offline";
  version?: string;
  error?: string;
};
export const initial: State = {
  mode: "agent",
  provider: "claude",
  chats: [],
  status: "connecting",
};

export type Action =
  | Event
  | {
      type: "open";
      id?: string;
      appId?: string;
      toolId?: string;
      mode?: Mode;
      native?: Selection;
    }
  | { type: "built"; id: string; toolId?: string; text: string }
  | { type: "toolError"; id: string; text: string }
  | { type: "clear" }
  | ({ type: "provider" } & Selection)
  | { type: "remove"; id: string }
  | { type: "link"; id: string; appId: string }
  | { type: "unlinkApp"; appId: string }
  | {
      type: "start";
      id: string;
      prompt: string;
      picks?: Picked[];
      retry?: boolean;
    }
  | { type: "connecting" | "offline" };

// Older versions stored assistant replies as plain text.
export function normalize(chats: unknown): Chat[] {
  if (!Array.isArray(chats)) return [];
  return chats.flatMap((chat) => {
    if (!chat || typeof chat.id !== "string" || !Array.isArray(chat.messages))
      return [];
    const messages: Message[] = chat.messages.map(
      (m: {
        role: string;
        text?: string;
        parts?: Part[];
        picks?: unknown;
        toolId?: string;
        failed?: string;
        stopped?: boolean;
        fix?: string;
      }) =>
        m.role === "user"
          ? {
              role: "user",
              text: m.text ?? "",
              ...(Array.isArray(m.picks) && m.picks.length
                ? { picks: m.picks as Picked[] }
                : {}),
            }
          : {
              role: "assistant",
              toolId: m.toolId,
              failed: m.failed,
              stopped: m.stopped,
              fix: m.fix,
              parts:
                m.parts ?? (m.text ? [{ kind: "text", text: m.text }] : []),
            },
    );
    return [
      {
        id: chat.id,
        mode: chat.mode === "tool" || chat.toolId ? "tool" : "agent",
        toolId: chat.toolId,
        account: chat.account,
        model: chat.model,
        api: chat.api,
        appId: typeof chat.appId === "string" ? chat.appId : undefined,
        provider: chat.provider === "codex" ? "codex" : "claude",
        sessionId: chat.sessionId,
        title:
          chat.title ??
          (messages[0]?.role === "user" ? messages[0].text : "Chat"),
        updatedAt: chat.updatedAt ?? 0,
        messages,
      },
    ];
  });
}

function edit(state: State, id: string | undefined, change: (c: Chat) => Chat) {
  if (!id) return state;
  return {
    ...state,
    chats: state.chats.map((c) => (c.id === id ? change(c) : c)),
  };
}

function lastAssistant(chat: Chat, change: (parts: Part[]) => Part[]): Chat {
  const last = chat.messages.at(-1);
  if (last?.role !== "assistant") return chat;
  return {
    ...chat,
    updatedAt: Date.now(),
    messages: [
      ...chat.messages.slice(0, -1),
      { ...last, parts: change(last.parts) },
    ],
  };
}

function fail(state: State, message: string) {
  return edit(state, state.running, (c) => {
    const last = c.messages.at(-1);
    return last?.role === "assistant"
      ? {
          ...c,
          messages: [...c.messages.slice(0, -1), { ...last, failed: message }],
        }
      : c;
  });
}

function lastParts(chat: Chat) {
  const m = chat.messages.at(-1);
  return m?.role === "assistant" ? m.parts : [];
}
export function selection(s: Selection): Selection {
  return {
    provider: s.provider,
    account: s.account,
    model: s.model,
    api: s.api,
  };
}
export function sameAccount(a: Selection, b: Selection) {
  return (
    a.provider === b.provider &&
    (a.account ?? a.provider) === (b.account ?? b.provider) &&
    a.api === b.api
  );
}
export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "connecting":
      return { ...state, status: "connecting", error: undefined };
    case "offline":
      return {
        ...fail(state, "The bridge disconnected during this response."),
        running: undefined,
        status: "offline",
        error:
          "Bridge disconnected. Run npm run setup in the Cotools folder, then reconnect.",
      };
    case "status":
      if (action.provider !== state.provider) return state;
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
    case "open": {
      if (state.running) return state;
      const chat = state.chats.find((c) => c.id === action.id);
      const mode = chat?.mode ?? action.mode ?? "agent";
      const next: Selection =
        chat ??
        (mode === "agent" && state.api
          ? (action.native ?? { provider: state.provider })
          : state);
      const changed = !sameAccount(next, state);
      return {
        ...state,
        ...selection(next),
        mode,
        active: chat?.id,
        draftApp: chat ? undefined : action.appId,
        draftTool: chat ? undefined : action.toolId,
        status: next.api ? "ready" : changed ? "connecting" : state.status,
        error: changed ? undefined : state.error,
      };
    }
    case "provider": {
      if (state.running) return state;
      const chat = state.chats.find((c) => c.id === state.active);
      const keep = sameAccount(state, action);
      return {
        ...state,
        ...selection(action),
        mode: action.api ? "tool" : state.mode,
        active: keep ? state.active : undefined,
        draftApp: action.api
          ? undefined
          : keep
            ? state.draftApp
            : (chat?.appId ?? state.draftApp),
        draftTool: keep ? state.draftTool : (chat?.toolId ?? state.draftTool),
        status: action.api ? "ready" : keep ? state.status : "connecting",
        error: keep ? state.error : undefined,
      };
    }
    case "built":
      return edit(state, action.id, (c) => ({
        ...c,
        toolId: action.toolId ?? c.toolId,
        messages: [
          ...c.messages.slice(0, -1),
          {
            role: "assistant",
            toolId: action.toolId,
            parts: [
              ...lastParts(c).filter((p) => p.kind === "tool"),
              { kind: "text", text: action.text },
            ],
          },
        ],
      }));
    case "toolError":
      return edit(state, action.id, (c) => ({
        ...c,
        messages: [
          ...c.messages,
          {
            role: "assistant",
            parts: [],
            failed: action.text,
            fix: action.text,
          },
        ],
      }));
    case "clear":
      return state.running
        ? state
        : {
            ...state,
            chats: [],
            active: undefined,
            draftApp: undefined,
            draftTool: undefined,
          };
    case "remove":
      return {
        ...state,
        chats: state.chats.filter((c) => c.id !== action.id),
        active: state.active === action.id ? undefined : state.active,
      };
    case "link":
      return edit(state, action.id, (c) =>
        c.appId ? c : { ...c, appId: action.appId },
      );
    case "unlinkApp":
      return {
        ...state,
        draftApp: state.draftApp === action.appId ? undefined : state.draftApp,
        chats: state.chats.map((c) =>
          c.appId === action.appId ? { ...c, appId: undefined } : c,
        ),
      };
    case "start": {
      const existing = state.chats.find((c) => c.id === action.id);
      const chat: Chat = existing ?? {
        id: action.id,
        appId: state.draftApp,
        ...selection(state),
        mode: state.mode,
        toolId: state.draftTool,
        title: action.prompt.slice(0, 120),
        updatedAt: Date.now(),
        messages: [],
      };
      const next: Chat = {
        ...chat,
        ...selection(state),
        updatedAt: Date.now(),
        messages: [
          ...(action.retry && chat.mode === "tool"
            ? chat.messages.slice(0, -2)
            : chat.messages),
          {
            role: "user",
            text: action.prompt,
            ...(action.picks?.length ? { picks: action.picks } : {}),
          },
          { role: "assistant", parts: [] },
        ],
      };
      return {
        ...state,
        active: action.id,
        draftApp: undefined,
        draftTool: undefined,
        running: action.id,
        error: undefined,
        chats: [next, ...state.chats.filter((c) => c.id !== action.id)],
      };
    }
    case "session":
      return edit(state, state.running, (c) => ({
        ...c,
        sessionId: action.id,
      }));
    case "delta":
      return edit(state, state.running, (c) =>
        lastAssistant(c, (parts) => {
          const last = parts.at(-1);
          if (last?.kind === "text")
            return [
              ...parts.slice(0, -1),
              { ...last, text: last.text + action.text },
            ];
          const text = action.text.replace(/^\s+/, "");
          return text ? [...parts, { kind: "text", text }] : parts;
        }),
      );
    case "activity":
      return edit(state, state.running, (c) =>
        lastAssistant(c, (parts) => [
          ...parts,
          { kind: "tool", name: action.name, detail: action.detail },
        ]),
      );
    case "tool":
      return state;
    case "notice":
      return { ...state, error: action.message };
    case "cancelled":
      return {
        ...edit(state, state.running, (c) => {
          const m = c.messages.at(-1);
          return m?.role === "assistant"
            ? {
                ...c,
                messages: [...c.messages.slice(0, -1), { ...m, stopped: true }],
              }
            : c;
        }),
        running: undefined,
      };
    case "done":
      return { ...state, running: undefined };
    case "error":
      if (!state.running)
        return {
          ...state,
          status: state.status === "connecting" ? "offline" : state.status,
          error: action.message,
        };
      return { ...fail(state, action.message), running: undefined };
  }
}
