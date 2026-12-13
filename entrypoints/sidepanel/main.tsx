import { useEffect, useReducer, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  hostName,
  type Event,
  type Provider,
  type Request,
} from "../../shared/protocol";
import {
  listApps,
  syncScripts,
  userScriptsAvailable,
  type App,
} from "../../shared/apps";
import type { Picked } from "../../shared/inspection";
import { initial, normalize, reducer, type State } from "./state";
import { runTool } from "./tools";
import { contextBlock, systemPrompt } from "./prompt";
import { ChatView, HistoryView } from "./Chat";
import { AppView, AppsView } from "./Apps";
import "../../extension/kit.css";
import "../../extension/panel.css";
import "./style.css";

type View =
  | { screen: "chat" }
  | { screen: "history" }
  | { screen: "apps" }
  | { screen: "app"; id: string };

function Root({ saved, windowId }: { saved: State; windowId: number }) {
  const [state, dispatch] = useReducer(reducer, saved);
  const [view, setView] = useState<View>({ screen: "chat" });
  const [apps, setApps] = useState<App[]>([]);
  const [scripts, setScripts] = useState(userScriptsAvailable);
  const [storageError, setStorageError] = useState(false);
  const port = useRef<ReturnType<typeof browser.runtime.connectNative> | null>(
    null,
  );
  const current = useRef(state);
  // The native port handles one request at a time, including resumed chats.
  const targetTabId = useRef<number | undefined>(undefined);
  current.current = state;
  const appsRef = useRef(apps);
  appsRef.current = apps;

  function post(request: Request) {
    port.current?.postMessage(request);
  }
  function connect() {
    targetTabId.current = undefined;
    port.current?.disconnect();
    dispatch({ type: "connecting" });
    try {
      const p = browser.runtime.connectNative(hostName);
      port.current = p;
      p.onMessage.addListener(async (event: Event) => {
        if (port.current !== p) return;
        if (event.type !== "tool") {
          if (
            event.type === "done" ||
            event.type === "cancelled" ||
            event.type === "error"
          )
            targetTabId.current = undefined;
          return dispatch(event);
        }
        const reply = await runTool(event.name, event.input, {
          tabId: targetTabId.current,
          onSaved: (app) => {
            const running = current.current.running;
            if (running) dispatch({ type: "link", id: running, appId: app.id });
          },
        });
        if (port.current === p)
          p.postMessage({
            type: "toolResult",
            id: event.id,
            ...reply,
          } satisfies Request);
      });
      p.onDisconnect.addListener(() => {
        void browser.runtime.lastError;
        if (port.current === p) {
          targetTabId.current = undefined;
          port.current = null;
          dispatch({ type: "offline" });
        }
      });
      p.postMessage({
        type: "status",
        provider: current.current.provider,
      } satisfies Request);
    } catch {
      dispatch({ type: "offline" });
    }
  }
  useEffect(() => {
    connect();
    return () => port.current?.disconnect();
  }, []);
  useEffect(() => {
    if (port.current) post({ type: "status", provider: state.provider });
  }, [state.provider]);

  // The whole panel takes the look of the agent that answers.
  useEffect(() => {
    document.body.dataset.skin = state.provider === "codex" ? "gpt" : "claude";
  }, [state.provider]);

  // Batch saves while a reply streams. Save at once when it ends.
  useEffect(() => {
    const save = () =>
      void browser.storage.local
        .set({ chats: state.chats, provider: state.provider })
        .then(
          () => setStorageError(false),
          () => setStorageError(true),
        );
    if (!state.running) return save();
    const timer = setTimeout(save, 300);
    return () => clearTimeout(timer);
  }, [state.chats, state.provider, state.running]);

  useEffect(() => {
    const load = () => void listApps().then(setApps);
    load();
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && "apps" in changes) load();
    };
    browser.storage.onChanged.addListener(changed);
    return () => browser.storage.onChanged.removeListener(changed);
  }, []);

  // The user turns on "Allow User Scripts" in another tab.
  useEffect(() => {
    if (scripts) {
      void syncScripts().catch(() => {});
      return;
    }
    const timer = setInterval(() => {
      if (userScriptsAvailable()) setScripts(true);
    }, 1500);
    return () => clearInterval(timer);
  }, [scripts]);

  const sending = useRef(false);
  async function send(text: string, picks: Picked[] = []) {
    const s = current.current;
    if (s.running || !port.current || sending.current) return false;
    sending.current = true;
    try {
      return await start(s, text, picks);
    } finally {
      sending.current = false;
    }
  }
  async function start(s: State, text: string, picks: Picked[]) {
    const chat = s.chats.find((c) => c.id === s.active);
    const app = appsRef.current.find(
      (a) => a.id === (chat?.appId ?? s.draftApp),
    );
    const [tab] = await browser.tabs
      .query({ active: true, windowId })
      .catch(() => []);
    if (!port.current) return false;
    targetTabId.current = tab?.id;
    try {
      post({
        type: "send",
        provider: s.provider,
        prompt: contextBlock(tab, app, picks) + text,
        system: systemPrompt,
        sessionId: chat?.sessionId,
      });
    } catch {
      targetTabId.current = undefined;
      dispatch({ type: "offline" });
      return false;
    }
    dispatch({
      type: "start",
      id: chat?.id ?? crypto.randomUUID(),
      prompt: text,
      picks,
    });
    return true;
  }

  function openChat(id?: string, appId?: string) {
    dispatch({ type: "open", id, appId });
    setView({ screen: "chat" });
  }

  const chat = state.chats.find((c) => c.id === state.active);
  const scope = apps.find((a) => a.id === (chat?.appId ?? state.draftApp));
  switch (view.screen) {
    case "history":
      return (
        <HistoryView
          chats={state.chats}
          apps={apps}
          back={() => setView({ screen: "chat" })}
          open={(id) => openChat(id)}
          remove={(id) => dispatch({ type: "remove", id })}
        />
      );
    case "apps":
      return (
        <AppsView
          apps={apps}
          chats={state.chats}
          scripts={scripts}
          back={() => setView({ screen: "chat" })}
          open={(id) => setView({ screen: "app", id })}
        />
      );
    case "app": {
      const app = apps.find((a) => a.id === view.id);
      if (!app) {
        setView({ screen: "apps" });
        return null;
      }
      return (
        <AppView
          app={app}
          chats={state.chats}
          back={() => setView({ screen: "apps" })}
          openChat={(id) => openChat(id)}
          newChat={() => openChat(undefined, app.id)}
          removed={() => {
            dispatch({ type: "unlinkApp", appId: app.id });
            setView({ screen: "apps" });
          }}
        />
      );
    }
    default:
      return (
        <ChatView
          key={state.active ?? `draft:${state.draftApp ?? ""}`}
          windowId={windowId}
          state={state}
          app={scope}
          scripts={scripts}
          storageError={storageError}
          send={send}
          stop={() => post({ type: "cancel" })}
          reconnect={connect}
          setProvider={(provider: Provider) =>
            dispatch({ type: "provider", provider })
          }
          openApps={() => setView({ screen: "apps" })}
          openApp={(id) => setView({ screen: "app", id })}
          openHistory={() => setView({ screen: "history" })}
          openChat={openChat}
          newChat={() => openChat()}
        />
      );
  }
}

async function mount() {
  const [{ chats, provider }, window] = await Promise.all([
    browser.storage.local.get(["chats", "provider"]),
    browser.windows.getCurrent(),
  ]);
  const saved = normalize(chats);
  createRoot(document.getElementById("root")!).render(
    <Root
      windowId={window.id!}
      saved={{
        ...initial,
        provider:
          (saved[0]?.provider ?? provider) === "codex" ? "codex" : "claude",
        chats: saved,
        active: saved[0]?.id,
      }}
    />,
  );
}
void mount();
