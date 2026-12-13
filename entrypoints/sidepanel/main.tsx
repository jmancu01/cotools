import { useEffect, useReducer, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { hostName, type Event, type Request } from "../../shared/protocol";
import {
  listApps,
  matchesUrl,
  syncScripts,
  userScriptsAvailable,
  type App,
} from "../../shared/apps";
import type { Picked } from "../../shared/inspection";
import {
  initial,
  normalize,
  reducer,
  type State,
  type Selection,
  type Mode,
  selection,
  sameAccount,
} from "./state";
import { historyWriter } from "./history";
import { runTool, type ToolContext } from "./tools";
import { contextBlock, systemPrompt } from "./prompt";
import { ChatView, HistoryView } from "./Chat";
import { AppView, AppsView } from "./Apps";
import { getSettings, saveSettings } from "../../extension/connect.js";
import { decide } from "../../extension/ai.js";
import { currentPage } from "../../extension/page.js";
import { buildTool, grantKey, type Attachment, type Approval } from "./builder";
import {
  SettingsView,
  applied,
  fromSettings,
  useAccounts,
  type Settings,
} from "./settings";
import { LibraryProvider, ToolsView, type Tool } from "./library";
import "../../extension/ui/ui.css";
import "../../extension/kit.css";
import "./panel.css";
import "../../extension/connect.css";
import "../../extension/panel.css";
import "./style.css";

type View =
  | { screen: "chat" }
  | { screen: "history" | "tools" | "settings" }
  | { screen: "apps" }
  | { screen: "app"; id: string };

function Root({
  saved,
  windowId,
  preferences,
  initialTools,
}: {
  initialTools?: Record<string, Tool>;
  saved: State;
  windowId: number;
  preferences: Settings;
}) {
  const [settings, setSettings] = useState(preferences);
  const sources = useAccounts();
  const [prefill, setPrefill] = useState("");
  const [writing, setWriting] = useState("");
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const grants = useRef(new Map<string, Set<string>>());
  const builder = useRef<AbortController | null>(null);
  const [page, setPage] =
    useState<Awaited<ReturnType<typeof currentPage>>>(null);
  const [connectors, setConnectors] = useState<string[]>([]);
  const [attachment, setAttachment] = useState(true);
  useEffect(() => {
    let revision = 0;
    const update = () => {
      const id = ++revision;
      currentPage(windowId)
        .then((page) => {
          if (id === revision) setPage(page);
        })
        .catch(() => {
          if (id === revision) setPage(null);
        });
    };
    update();
    browser.tabs.onActivated.addListener(update);
    browser.tabs.onUpdated.addListener(update);
    return () => {
      revision++;
      browser.tabs.onActivated.removeListener(update);
      browser.tabs.onUpdated.removeListener(update);
    };
  }, [windowId]);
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
  const readVersions = useRef(new Map<string, number>());
  const removal = useRef<ToolContext["removal"]>(undefined);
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
          removal: removal.current,
          readVersions: readVersions.current,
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
        account: current.current.account,
      } satisfies Request);
    } catch {
      dispatch({ type: "offline" });
    }
  }
  useEffect(() => {
    if (!state.api) connect();
    return () => {
      const old = port.current;
      port.current = null;
      old?.disconnect();
      builder.current?.abort();
    };
  }, [state.provider, state.account ?? state.provider, state.api]);

  function choose(choice: Selection, next: Settings = settings) {
    if (current.current.running) return;
    const updated = applied(next, choice);
    if (choice.api && !current.current.api)
      updated.lastNative = selection(current.current);
    if (
      !choice.api &&
      sameAccount(current.current, choice) &&
      current.current.status === "offline"
    )
      connect();
    if (!sameAccount(current.current, choice)) setConnectors([]);
    dispatch({ type: "provider", ...choice });
    setSettings(updated);
    void saveSettings(updated).catch(() => setStorageError(true));
  }
  useEffect(() => {
    let live = true;
    const handoff = async () => {
      const { openSettings, firstPrompt, firstMode, handoffWindow } =
        await browser.storage.session.get([
          "openSettings",
          "firstPrompt",
          "firstMode",
          "handoffWindow",
        ]);
      if (handoffWindow !== undefined && handoffWindow !== windowId) return;
      if (!live || current.current.running) return;
      if (openSettings) setView({ screen: "settings" });
      else if (typeof firstPrompt === "string" && firstPrompt) {
        const prefs = await getSettings();
        if (!live || current.current.running) return;
        if (prefs.provider)
          dispatch({ type: "provider", ...fromSettings(prefs) });
        openChat(undefined, undefined, firstMode === "tool" ? "tool" : "agent");
        setPrefill(firstPrompt);
      } else return;
      await browser.storage.session.remove([
        "firstPrompt",
        "firstMode",
        "openSettings",
        "handoffWindow",
      ]);
    };
    const changed = (
      changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
      area: string,
    ) => {
      if (
        area === "session" &&
        (changes.firstPrompt?.newValue || changes.openSettings?.newValue)
      )
        void handoff();
      if (area === "local" && changes.settings) {
        const prefs = (changes.settings.newValue ?? {}) as Settings;
        setSettings(prefs);
        const before = fromSettings(
          (changes.settings.oldValue ?? {}) as Settings,
        );
        const after = fromSettings(prefs);
        if (
          !current.current.running &&
          prefs.provider &&
          (!sameAccount(before, after) || before.model !== after.model)
        ) {
          if (!sameAccount(current.current, after)) setConnectors([]);
          dispatch({ type: "provider", ...after });
        }
      }
    };
    browser.storage.onChanged.addListener(changed);
    void handoff();
    return () => {
      live = false;
      browser.storage.onChanged.removeListener(changed);
    };
  }, [state.running]);

  const [writeHistory] = useState(() => historyWriter(saved.chats));
  // Save the prompt immediately, batch streamed fragments and flush on completion.
  const lastTurn = useRef<string | undefined>(undefined);
  useEffect(() => {
    const save = () =>
      void writeHistory(state.chats).then(
        () => setStorageError(false),
        () => setStorageError(true),
      );
    const starting = state.running !== lastTurn.current;
    lastTurn.current = state.running;
    if (!state.running || starting) return save();
    const timer = setTimeout(save, 300);
    return () => clearTimeout(timer);
  }, [state.chats, state.running, writeHistory]);

  useEffect(() => {
    const load = () => void listApps().then(setApps);
    load();
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && "apps" in changes) load();
    };
    browser.storage.onChanged.addListener(changed);
    return () => browser.storage.onChanged.removeListener(changed);
  }, []);

  // Chrome can leave the namespace present after a user revokes access.
  useEffect(() => {
    let live = true;
    const check = async () => {
      try {
        await browser.userScripts.getScripts();
        if (live) setScripts(true);
      } catch {
        if (live) setScripts(false);
      }
    };
    void check();
    if (scripts)
      void syncScripts().catch((e) =>
        dispatch({ type: "notice", message: e.message }),
      );
    const timer = setInterval(check, 1500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [scripts]);

  function answer(call: Approval, decision: "once" | "chat" | "deny") {
    if (!builder.current || !state.running) return;
    if (decision === "chat" && call.readOnly)
      grants.current.get(state.running)?.add(grantKey(call));
    setApprovals((list) => list.filter((a) => a.id !== call.id));
    void decide(settings, call.id, decision !== "deny").catch((e) =>
      dispatch({ type: "notice", message: e.message }),
    );
  }
  function stop() {
    if (builder.current) builder.current.abort();
    else post({ type: "cancel" });
  }
  async function startBuilder(
    s: State,
    text: string,
    picks: Picked[],
    options: Attachment,
    retry: boolean,
  ) {
    const existing = s.chats.find((c) => c.id === s.active);
    const chat =
      retry && existing
        ? { ...existing, messages: existing.messages.slice(0, -2) }
        : existing;
    const id = chat?.id ?? crypto.randomUUID();
    const controller = new AbortController();
    builder.current = controller;
    const allowed = grants.current.get(id) ?? new Set<string>();
    grants.current.set(id, allowed);
    dispatch({ type: "start", id, prompt: text, picks, retry });
    try {
      if (s.api && s.api !== "builtin" && s.api !== settings.apiProvider)
        throw new Error("Set up this API provider again in Settings.");
      const active = options.page ? await currentPage(windowId) : null;
      if (
        options.page &&
        (active?.tabId !== page?.tabId || active?.url !== page?.url)
      )
        throw new Error(
          "The active tab changed. Check the page and try again.",
        );
      await buildTool({
        id,
        chat,
        text,
        picks,
        toolId: chat?.toolId ?? s.draftTool,
        settings: applied(settings, s),
        attachment: options,
        page: active,
        allowed,
        signal: controller.signal,
        dispatch,
        approval: (call) => setApprovals((list) => [...list, call]),
        writing: setWriting,
      });
      dispatch({ type: "done" });
    } catch (e) {
      if (controller.signal.aborted) dispatch({ type: "cancelled" });
      else dispatch({ type: "error", message: (e as Error).message });
    } finally {
      builder.current = null;
      setWriting("");
      setApprovals([]);
    }
  }
  const sending = useRef(false);
  async function send(text: string, picks: Picked[] = [], retry = false) {
    const s = current.current;
    if (s.running || sending.current || s.status !== "ready") return false;
    setPrefill("");
    if (s.mode === "tool") {
      if (builder.current) return false;
      const share = attachment && !!page && scripts;
      void startBuilder(
        s,
        text,
        share ? picks : [],
        { page: share, connectors },
        retry,
      );
      return true;
    }
    if (!port.current) return false;
    sending.current = true;
    try {
      return await start(s, text, picks);
    } finally {
      sending.current = false;
    }
  }
  async function start(
    s: State,
    text: string,
    picks: Picked[],
    selected?: ToolContext["removal"],
  ) {
    const chat = s.chats.find((c) => c.id === s.active);
    const app = appsRef.current.find(
      (a) => a.id === (chat?.appId ?? s.draftApp),
    );
    const [tab] = await browser.tabs
      .query({ active: true, windowId })
      .catch(() => []);
    if (
      !port.current ||
      (!selected && current.current.active !== s.active) ||
      current.current.mode !== s.mode
    )
      return false;
    if (selected && (!app || !matchesUrl(app.matches, tab?.url)))
      throw new Error("Open a matching page to test this change.");
    removal.current = selected;
    readVersions.current = new Map(app ? [[app.id, app.updatedAt]] : []);
    targetTabId.current = tab?.id;
    try {
      post({
        type: "send",
        provider: s.provider,
        account: s.account,
        model: s.model,
        prompt: contextBlock(tab, app, picks) + text,
        system: systemPrompt,
        sessionId: chat?.sessionId,
      });
    } catch {
      targetTabId.current = undefined;
      dispatch({ type: "offline" });
      return false;
    }
    if (selected) openChat(undefined, selected.appId);
    dispatch({
      type: "start",
      id: chat?.id ?? crypto.randomUUID(),
      prompt: text,
      picks,
    });
    return true;
  }

  function openChat(
    id?: string,
    appId?: string,
    mode: Mode = "agent",
    toolId?: string,
  ) {
    if (current.current.running) return;
    setPrefill("");
    setConnectors([]);
    setAttachment(true);
    dispatch({
      type: "open",
      id,
      appId,
      mode,
      toolId,
      native: settings.lastNative,
    });
    setView({ screen: "chat" });
  }

  const chat = state.chats.find((c) => c.id === state.active);
  const scope = apps.find((a) => a.id === (chat?.appId ?? state.draftApp));
  const back = () => setView({ screen: "chat" });
  function edit(id?: string) {
    openChat(
      id ? state.chats.find((c) => c.toolId === id)?.id : undefined,
      undefined,
      "tool",
      id,
    );
  }
  function onFailure(id: string, text: string) {
    if (!chat || chat.toolId !== id || state.running) return false;
    if (!chat.messages.some((m) => m.role === "assistant" && m.fix === text))
      dispatch({ type: "toolError", id: chat.id, text });
    return true;
  }
  return (
    <LibraryProvider
      initialTools={initialTools}
      edit={edit}
      onFailure={onFailure}
    >
      {screen()}
    </LibraryProvider>
  );
  function screen() {
    switch (view.screen) {
      case "tools":
        return <ToolsView back={back} />;
      case "settings":
        return (
          <SettingsView
            settings={settings}
            sources={sources}
            choose={choose}
            back={back}
          />
        );
      case "history":
        return (
          <HistoryView
            chats={state.chats}
            apps={apps}
            back={() => setView({ screen: "chat" })}
            open={(id) => openChat(id)}
            remove={(id) => {
              grants.current.delete(id);
              dispatch({ type: "remove", id });
            }}
            clear={() => {
              grants.current.clear();
              dispatch({ type: "clear" });
            }}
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
            busy={!!state.running}
            canEdit={!state.api && state.status === "ready"}
            removeFeature={async (featureId) => {
              const feature = app.features.find((f) => f.id === featureId);
              if (!feature || current.current.running || sending.current)
                return;
              sending.current = true;
              try {
                const text = `Remove the feature ${JSON.stringify(feature.name)} (id ${featureId}). Keep every other feature and verify the result.`;
                const sent = await start(
                  { ...state, active: undefined, draftApp: app.id },
                  text,
                  [],
                  { appId: app.id, featureId, updatedAt: app.updatedAt },
                );
                if (!sent)
                  throw new Error("Connect the browser agent and try again.");
              } finally {
                sending.current = false;
              }
            }}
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
            key={
              state.active ??
              [state.mode, state.draftApp, state.draftTool].join(":")
            }
            options={{
              settings,
              sources,
              prefill,
              writing,
              approval: approvals[0],
              answer,
              connectors,
              setConnectors,
              attachment,
              setAttachment,
              page,
              mode: (mode) => openChat(undefined, undefined, mode),
              tools: () => setView({ screen: "tools" }),
              settingsView: () => setView({ screen: "settings" }),
            }}
            windowId={windowId}
            state={state}
            app={scope}
            scripts={scripts}
            storageError={storageError}
            send={send}
            stop={stop}
            reconnect={connect}
            setProvider={choose}
            openApps={() => setView({ screen: "apps" })}
            openApp={(id) => setView({ screen: "app", id })}
            openHistory={() => setView({ screen: "history" })}
            openChat={openChat}
            newChat={() => openChat(undefined, undefined, state.mode)}
          />
        );
    }
  }
}

async function mount() {
  const [{ chats, provider, settings, tools }, window] = await Promise.all([
    browser.storage.local.get(["chats", "provider", "settings", "tools"]),
    browser.windows.getCurrent(),
  ]);
  const saved = normalize(chats);
  const prefs = (settings ?? {}) as Settings;
  const chosen =
    saved[0] ??
    fromSettings(
      prefs.provider
        ? prefs
        : { provider: provider === "codex" ? "codex" : "claude-code" },
    );
  createRoot(document.getElementById("root")!).render(
    <Root
      initialTools={tools as Record<string, Tool> | undefined}
      preferences={prefs}
      windowId={window.id!}
      saved={{
        ...initial,
        provider: chosen.provider,
        account: chosen.account,
        model: chosen.model,
        api: chosen.api,
        status: chosen.api ? "ready" : "connecting",
        mode: saved[0]?.mode ?? (chosen.api ? "tool" : "agent"),
        chats: saved,
        active: saved[0]?.id,
      }}
    />,
  );
}
void mount();
