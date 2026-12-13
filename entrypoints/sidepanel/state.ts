import type { Event, Image, Provider } from "../../shared/protocol";
import type { Picked } from "../../shared/inspection";
import { siteKey, isSiteKey } from "../../shared/catalog";

// Access belongs to the conversation. The app's surface never selects a model or grants access.
export type Access = "full" | "restricted";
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
  | { role: "user"; text: string; picks?: Picked[]; images?: Image[] }
  | {
      role: "assistant";
      parts: Part[];
      failed?: string;
      previewId?: string;
      stopped?: boolean;
      fix?: string;
    };
export type Chat = Selection & {
  access: Access;
  // Most recently edited app first. A conversation can create more than one.
  appKeys: string[];
  id: string;
  sessionId?: string;
  title: string;
  updatedAt: number;
  messages: Message[];
};
export type State = Selection & {
  access: Access;
  chats: Chat[];
  // The chat on screen, or undefined for a new chat scoped to draftApp.
  active?: string;
  draftApp?: string;
  // Chats with a turn in progress, oldest first. Each has its own connection.
  running: string[];
  status: "connecting" | "ready" | "offline";
  version?: string;
  // The installed connector's version. An older one would drop images.
  host?: number;
  error?: string;
};
export const initial: State = {
  access: "full",
  provider: "claude",
  chats: [],
  running: [],
  status: "connecting",
};

// A turn's events carry the chat they belong to. The panel's own connection sends "",
// which touches no turn; left out, it means the only turn there is.
export type Action =
  | (Event & { chat?: string })
  | {
      type: "open";
      id?: string;
      key?: string;
      access?: Access;
      native?: Selection;
    }
  | { type: "reply"; id: string; text: string }
  | { type: "toolError"; id: string; text: string }
  | { type: "clear" }
  | ({ type: "provider" } & Selection)
  | { type: "remove"; id: string }
  | { type: "link"; id: string; key: string }
  | { type: "unlink"; key: string }
  | {
      type: "start";
      id: string;
      prompt: string;
      picks?: Picked[];
      images?: Image[];
      retry?: boolean;
      // A queued follow-up sent to a chat that isn't on screen.
      background?: boolean;
    }
  | { type: "connecting" | "offline"; chat?: string };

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
        images?: unknown;
        toolId?: string;
        previewId?: string;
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
              ...(Array.isArray(m.images) && m.images.length
                ? { images: m.images as Image[] }
                : {}),
            }
          : {
              role: "assistant",
              previewId: m.previewId ?? m.toolId,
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
        access:
          chat.api ||
          chat.access === "restricted" ||
          chat.mode === "tool" ||
          (!chat.access && !chat.mode && chat.toolId)
            ? "restricted"
            : "full",
        appKeys: Array.isArray(chat.appKeys)
          ? [
              ...new Set<string>(
                chat.appKeys.filter((key: unknown) => typeof key === "string"),
              ),
            ]
          : [
              ...(typeof chat.toolId === "string" ? [chat.toolId] : []),
              ...(typeof chat.appId === "string" ? [siteKey(chat.appId)] : []),
            ],
        account: chat.account,
        model: chat.model,
        api: chat.api,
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

function fail(state: State, id: string | undefined, message: string) {
  return edit(state, id, (c) => {
    const last = c.messages.at(-1);
    return last?.role === "assistant"
      ? {
          ...c,
          messages: [...c.messages.slice(0, -1), { ...last, failed: message }],
        }
      : c;
  });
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
function focusApp(chat: Chat, key: string) {
  return [key, ...chat.appKeys.filter((other) => other !== key)];
}

function ended(state: State, id: string | undefined) {
  return { ...state, running: state.running.filter((other) => other !== id) };
}

export function reducer(state: State, action: Action): State {
  const turn =
    "chat" in action && action.chat !== undefined
      ? action.chat || undefined
      : state.running[0];
  switch (action.type) {
    case "connecting":
      return { ...state, status: "connecting", error: undefined };
    case "offline":
      // One turn's connection dropping leaves the others and the panel's own alone.
      if (turn)
        return ended(
          fail(state, turn, "The connector disconnected during this response."),
          turn,
        );
      return {
        ...state,
        status: "offline",
        error:
          "Connector disconnected. Open Setup and permissions in Settings.",
      };
    case "status":
      if (action.provider !== state.provider) return state;
      return {
        ...state,
        version: action.version,
        host: action.host,
        status: action.signedIn ? "ready" : "offline",
        error: action.signedIn
          ? undefined
          : action.provider === "codex"
            ? "Run codex login in Terminal, then reconnect."
            : "Sign in with claude auth login in Terminal, then reconnect.",
      };
    case "open": {
      const chat = state.chats.find((c) => c.id === action.id);
      const access =
        chat?.access ?? action.access ?? (state.api ? "restricted" : "full");
      const next: Selection =
        chat ??
        (access === "full" && state.api
          ? (action.native ?? { provider: state.provider })
          : state);
      const changed = !sameAccount(next, state);
      const key = action.key;
      // Opening a shared conversation from an app targets the selected app,
      // even if a different one was edited more recently in that chat.
      const focused =
        chat && key && chat.appKeys[0] !== key && chat.appKeys.includes(key)
          ? edit(state, chat.id, (c) => ({ ...c, appKeys: focusApp(c, key) }))
          : state;
      return {
        ...focused,
        ...selection(next),
        access,
        active: chat?.id,
        draftApp: chat ? undefined : action.key,
        status: next.api ? "ready" : changed ? "connecting" : state.status,
        error: changed ? undefined : state.error,
      };
    }
    case "provider": {
      const chat = state.chats.find((c) => c.id === state.active);
      const keep = sameAccount(state, action);
      const key = keep ? state.draftApp : (chat?.appKeys[0] ?? state.draftApp);
      return {
        ...state,
        ...selection(action),
        access: action.api ? "restricted" : state.api ? "full" : state.access,
        active: keep ? state.active : undefined,
        draftApp: action.api && key && isSiteKey(key) ? undefined : key,
        status: action.api ? "ready" : keep ? state.status : "connecting",
        error: keep ? state.error : undefined,
      };
    }
    case "link":
      return edit(state, action.id, (c) => {
        const last = c.messages.at(-1);
        return {
          ...c,
          appKeys: focusApp(c, action.key),
          messages:
            last?.role === "assistant" && !isSiteKey(action.key)
              ? [...c.messages.slice(0, -1), { ...last, previewId: action.key }]
              : c.messages,
        };
      });
    case "unlink":
      return {
        ...state,
        draftApp: state.draftApp === action.key ? undefined : state.draftApp,
        chats: state.chats.map((c) =>
          c.appKeys.includes(action.key)
            ? { ...c, appKeys: c.appKeys.filter((key) => key !== action.key) }
            : c,
        ),
      };
    case "reply":
      return edit(state, action.id, (c) =>
        lastAssistant(c, (parts) => [
          ...parts.filter((p) => p.kind === "tool"),
          { kind: "text", text: action.text },
        ]),
      );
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
      // Chats still working stay.
      if (state.chats.every((c) => state.running.includes(c.id))) return state;
      return {
        ...state,
        chats: state.chats.filter((c) => state.running.includes(c.id)),
        active:
          state.active && state.running.includes(state.active)
            ? state.active
            : undefined,
        draftApp: undefined,
      };
    case "remove":
      if (state.running.includes(action.id)) return state;
      return {
        ...state,
        chats: state.chats.filter((c) => c.id !== action.id),
        active: state.active === action.id ? undefined : state.active,
      };
    case "start": {
      const existing = state.chats.find((c) => c.id === action.id);
      const chat: Chat = existing ?? {
        id: action.id,
        appKeys: state.draftApp ? [state.draftApp] : [],
        ...selection(state),
        access: state.access,
        title: action.prompt.slice(0, 120) || "Image",
        updatedAt: Date.now(),
        messages: [],
      };
      // A background follow-up keeps its chat's own model, not the one on screen.
      const next: Chat = {
        ...chat,
        ...selection(action.background ? chat : state),
        updatedAt: Date.now(),
        messages: [
          ...(action.retry && chat.access === "restricted"
            ? chat.messages.slice(0, -2)
            : chat.messages),
          {
            role: "user",
            text: action.prompt,
            ...(action.picks?.length ? { picks: action.picks } : {}),
            ...(action.images?.length ? { images: action.images } : {}),
          },
          { role: "assistant", parts: [] },
        ],
      };
      return {
        ...state,
        ...(action.background
          ? {}
          : { active: action.id, draftApp: undefined, error: undefined }),
        running: [...state.running.filter((id) => id !== action.id), action.id],
        chats: [next, ...state.chats.filter((c) => c.id !== action.id)],
      };
    }
    case "session":
      return edit(state, turn, (c) => ({
        ...c,
        sessionId: action.id,
      }));
    case "delta":
      return edit(state, turn, (c) =>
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
      return edit(state, turn, (c) =>
        lastAssistant(c, (parts) => [
          ...parts,
          { kind: "tool", name: action.name, detail: action.detail },
        ]),
      );
    case "tool":
      return state;
    case "notice":
      // A turn's notice shows only while its chat is on screen.
      return action.chat && action.chat !== state.active
        ? state
        : { ...state, error: action.message };
    case "cancelled":
      return ended(
        edit(state, turn, (c) => {
          const m = c.messages.at(-1);
          return m?.role === "assistant"
            ? {
                ...c,
                messages: [...c.messages.slice(0, -1), { ...m, stopped: true }],
              }
            : c;
        }),
        turn,
      );
    case "done":
      return ended(state, turn);
    case "error":
      if (!turn)
        return {
          ...state,
          status: state.status === "connecting" ? "offline" : state.status,
          error: action.message,
        };
      return ended(fail(state, turn, action.message), turn);
  }
}
