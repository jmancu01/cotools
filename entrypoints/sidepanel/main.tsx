import { HOST_VERSION } from "../../extension/host-version.js";
import type { Image } from "../../shared/protocol";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { hostName, type Event, type Request } from "../../shared/protocol";
import {
  matchesUrl,
  syncScripts,
  userScriptsAvailable,
} from "../../shared/apps";
import type { Picked } from "../../shared/inspection";
import {
  initial,
  normalize,
  reducer,
  type State,
  type Selection,
  type Access,
  selection,
  sameAccount,
} from "./state";
import { historyWriter } from "./history";
import { runTool, currentPage, type ToolContext } from "./tools";
import { contextBlock, systemPrompt } from "./prompt";
import { ChatView } from "./Chat";
import type { Queued } from "./Queue";
import { AppView, AppsView } from "./Apps";
import { getSettings, saveSettings } from "../../extension/connect.js";
import { decide } from "../../extension/ai.js";
import { buildTool, grantKey, type Attachment, type Approval, imagesOnly } from "./builder";
import {
  SettingsView,
  applied,
  fromSettings,
  useAccounts,
  type Settings,
} from "./settings";
import { HealthProvider } from "./AppHealth";
import { LibraryProvider } from "./library";
import {
  appKey,
  catalogKey,
  isSiteKey,
  readCatalog,
  siteKey,
  type Catalog,
  type CatalogApp,
} from "../../shared/catalog";
import { useAppConsent } from "./AppConsent";
import "../../extension/ui/ui.css";
import "../../extension/kit.css";
import "./panel.css";
import "../../extension/connect.css";
import "../../extension/panel.css";
import "./style.css";

// Opened from the keyboard: no movement (panel.css).
addEventListener("keydown", () => document.documentElement.setAttribute("data-still", ""), true);
addEventListener("pointerdown", () => document.documentElement.removeAttribute("data-still"), true);

type View =
  | { screen: "chat" }
  | { screen: "settings" }
  | { screen: "apps" }
  | { screen: "app"; key: string };

function Root({
  saved,
  windowId,
  preferences,
  initialApps,
}: {
  initialApps: CatalogApp[];
  saved: State;
  windowId: number;
  preferences: Settings;
}) {
  const [settings, setSettings] = useState(preferences);
  const sources = useAccounts();
  // Loaded with the panel, so the model button and menu are right before anyone opens them.
  useEffect(() => void sources.refresh(), []);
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
  const [records, setRecords] = useState(initialApps);
  const apps = useMemo(
    () => Object.fromEntries(records.map((app) => [appKey(app), app])),
    [records],
  );
  const sites = useMemo(
    () => records.filter((a) => a.kind === "site"),
    [records],
  );
  const consent = useAppConsent();
  const [scripts, setScripts] = useState(userScriptsAvailable);
  const [storageError, setStorageError] = useState(false);
  const port = useRef<ReturnType<typeof browser.runtime.connectNative> | null>(
    null,
  );
  const current = useRef(state);
  // The native port handles one request at a time, including resumed chats.
  const targetTabId = useRef<number | undefined>(undefined);
  const readVersions = useRef(new Map<string, number>());
  const draft = useRef<ToolContext["draft"]>(undefined);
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
          ) {
            targetTabId.current = undefined;
            consent.cancel();
          }
          return dispatch(event);
        }
        const reply = await runTool(event.name, event.input, {
          tabId: targetTabId.current,
          removal: removal.current,
          draft: draft.current,
          readVersions: readVersions.current,
          confirmScope: consent.confirmScope,
          confirmDelete: consent.confirmDelete,
          onDeleted: (kind, id) =>
            dispatch({ type: "unlink", key: appKey({ kind, id }) }),
          onEvidence: (detail) =>
            dispatch({ type: "activity", name: "app_evidence", detail }),
          onSaved: (app) => {
            const running = current.current.running;
            if (running)
              dispatch({ type: "link", id: running, key: siteKey(app.id) });
          },
        });
        if (port.current === p && event.name === "save_app" && reply.isError)
          dispatch({ type: "activity", name: "app_rejected" });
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
          consent.cancel();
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
      consent.cancel();
    };
  }, [state.provider, state.account ?? state.provider, state.api]);

  function choose(choice: Selection, next: Settings = settings) {
    if (current.current.running) return;
    if (choice.api === "builtin" && sources.nano !== "available") {
      void browser.tabs.create({ url: "welcome.html#nano" });
      return;
    }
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
      const { openApps, openSettings, firstPrompt, firstMode, handoffWindow } =
        await browser.storage.session.get([
          "openApps",
          "openSettings",
          "firstPrompt",
          "firstMode",
          "handoffWindow",
        ]);
      if (handoffWindow !== undefined && handoffWindow !== windowId) return;
      if (!live || current.current.running) return;
      if (openApps) setView({ screen: "apps" });
      else if (openSettings) setView({ screen: "settings" });
      else if (typeof firstPrompt === "string") {
        const prefs = await getSettings();
        if (!live || current.current.running) return;
        if (prefs.provider)
          dispatch({ type: "provider", ...fromSettings(prefs) });
        openChat(
          undefined,
          undefined,
          firstMode === "tool" ? "restricted" : "full",
        );
        if (prefs.provider === "builtin") setAttachment(false);
        setPrefill(firstPrompt);
      } else return;
      await browser.storage.session.remove([
        "openApps",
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
        (changes.firstPrompt?.newValue !== undefined ||
          changes.openSettings?.newValue ||
          changes.openApps?.newValue)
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
    let live = true;
    let changedDuringMount = false;
    function update(next: CatalogApp[]) {
      const keys = new Set(next.map(appKey));
      for (const previous of Object.keys(appsRef.current)) {
        if (!keys.has(previous)) dispatch({ type: "unlink", key: previous });
      }
      setRecords(next);
    }
    const changed = (
      changes: Record<string, { newValue?: unknown }>,
      area: string,
    ) => {
      if (area !== "local" || !(catalogKey in changes)) return;
      changedDuringMount = true;
      const catalog = changes[catalogKey]?.newValue as Catalog | undefined;
      if (catalog && catalog.version !== 1) return setStorageError(true);
      update(catalog?.apps ?? []);
    };
    browser.storage.onChanged.addListener(changed);
    // Cover changes between the initial load and subscribing.
    void readCatalog()
      .then((next) => {
        if (live && !changedDuringMount) update(next);
      })
      .catch(() => setStorageError(true));
    return () => {
      live = false;
      browser.storage.onChanged.removeListener(changed);
    };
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
    consent.cancel();
    if (builder.current) builder.current.abort();
    else post({ type: "cancel" });
  }
  async function startBuilder(
    s: State,
    text: string,
    picks: Picked[],
    images: Image[],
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
    dispatch({ type: "start", id, prompt: text, picks, images, retry });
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
        images,
        toolId: chat?.appKeys[0] ?? s.draftApp,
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
  async function send(
    text: string,
    picks: Picked[] = [],
    retry = false,
    images: Image[] = [],
  ) {
    const s = current.current;
    if (s.running || sending.current || s.status !== "ready") return false;
    if (images.length && !s.api && !((s.host ?? 0) >= HOST_VERSION)) {
      dispatch({
        type: "notice",
        message:
          "Update the connector to send images: Settings, then Setup and permissions.",
      });
      return false;
    }
    setPrefill("");
    if (s.access === "restricted") {
      if (builder.current) return false;
      const share = attachment && !!page && scripts;
      void startBuilder(
        s,
        text,
        share ? picks : [],
        images,
        { page: share, connectors },
        retry,
      );
      return true;
    }
    if (!port.current) return false;
    sending.current = true;
    try {
      return await start(s, text, picks, undefined, images);
    } finally {
      sending.current = false;
    }
  }
  async function start(
    s: State,
    text: string,
    picks: Picked[],
    selected?: ToolContext["removal"],
    images: Image[] = [],
  ) {
    const chat = s.chats.find((c) => c.id === s.active);
    const scope = appsRef.current[chat?.appKeys[0] ?? s.draftApp ?? ""];
    const app = scope?.kind === "site" ? scope : undefined;
    const [tab] = await browser.tabs
      .query({ active: true, windowId })
      .catch(() => []);
    if (
      !port.current ||
      (!selected && current.current.active !== s.active) ||
      current.current.access !== s.access
    )
      return false;
    if (selected && (!app || !matchesUrl(app.matches, tab?.url)))
      throw new Error("Open a matching page to test this change.");
    const id = chat?.id ?? crypto.randomUUID();
    draft.current = {
      id: scope?.kind === "html" ? scope.id : undefined,
      saved: (key) => dispatch({ type: "link", id, key }),
    };
    removal.current = selected;
    readVersions.current = new Map(app ? [[app.id, app.updatedAt]] : []);
    targetTabId.current = tab?.id;
    try {
      post({
        type: "send",
        provider: s.provider,
        account: s.account,
        model: s.model,
        prompt: contextBlock(tab, scope, picks) + (text || imagesOnly),
        ...(images.length ? { images } : {}),
        system: systemPrompt,
        sessionId: chat?.sessionId,
      });
    } catch {
      targetTabId.current = undefined;
      dispatch({ type: "offline" });
      return false;
    }
    if (selected) openChat(undefined, siteKey(selected.appId));
    dispatch({
      type: "start",
      id,
      prompt: text,
      picks,
      images,
    });
    return true;
  }

  function openChat(
    id?: string,
    key?: string,
    access: Access = current.current.api && !(key && isSiteKey(key))
      ? "restricted"
      : "full",
  ) {
    if (current.current.running) return;
    setPrefill("");
    setConnectors([]);
    setAttachment(true);
    dispatch({ type: "open", id, key, access, native: settings.lastNative });
    setView({ screen: "chat" });
  }

  const chat = state.chats.find((c) => c.id === state.active);
  const scope = apps[chat?.appKeys[0] ?? state.draftApp ?? ""];
  const back = () => setView({ screen: "chat" });

  // Follow-ups written while a turn runs. Held here because the chat view remounts between chats.
  const [queues, setQueues] = useState<Record<string, Queued[]>>({});
  const forced = useRef(false);
  const lastRunning = useRef<string | undefined>(undefined);
  const queued = (state.active && queues[state.active]) || [];
  function setQueued(change: (list: Queued[]) => Queued[]) {
    const id = current.current.active;
    if (id) setQueues((all) => ({ ...all, [id]: change(all[id] ?? []) }));
  }
  function move(item: string, to: number) {
    setQueued((list) => {
      const found = list.find((q) => q.id === item);
      if (!found || to < 0 || to >= list.length) return list;
      const rest = list.filter((q) => q !== found);
      return [...rest.slice(0, to), found, ...rest.slice(to)];
    });
  }
  async function sendQueued(id: string) {
    const at = queued.findIndex((q) => q.id === id);
    const item = queued[at];
    if (!item || sending.current) return;
    if (item.picks.length && item.url !== page?.url)
      return dispatch({
        type: "notice",
        message:
          "The page changed since you queued this. Edit it and pick again.",
      });
    // Leave the queue at once, and come back to the same place if it can't be sent.
    setQueued((list) => list.filter((q) => q.id !== id));
    if (!(await send(item.text, item.picks, false, item.images)))
      setQueued((list) => [...list.slice(0, at), item, ...list.slice(at)]);
  }
  // A clean finish sends the next one. After Stop or an error the queue waits for you.
  useEffect(() => {
    const ended = lastRunning.current;
    lastRunning.current = state.running;
    if (!ended || state.running || ended !== state.active) return;
    const now = forced.current;
    forced.current = false;
    const reply = state.chats.find((c) => c.id === ended)?.messages.at(-1);
    const clean =
      reply?.role === "assistant" && !reply.stopped && !reply.failed;
    const next = queued[0];
    if (next && (now || clean)) void sendQueued(next.id);
  }, [state.running]);
  const queue = {
    items: queued,
    add(item: Omit<Queued, "id" | "url">, now = false) {
      const id = crypto.randomUUID();
      setQueued((list) => {
        const added = { ...item, id, url: page?.url };
        return now ? [added, ...list] : [...list, added];
      });
      if (now) {
        forced.current = true;
        stop();
      }
    },
    remove: (id: string) => setQueued((list) => list.filter((q) => q.id !== id)),
    move,
    clear: () => setQueued(() => []),
    sendNow(id: string) {
      if (!current.current.running) return void sendQueued(id);
      move(id, 0);
      forced.current = true;
      stop();
    },
  };
  function edit(key: string) {
    const existing = state.chats.find((c) => c.appKeys.includes(key));
    // Keep folder imports isolated. Edits always create an independent local copy.
    const app = apps[key];
    const restricted = app?.kind === "html" && app.source === "cli";
    openChat(existing?.id, key, restricted ? "restricted" : undefined);
  }
  function onFailure(id: string, text: string) {
    if (!chat || chat.appKeys[0] !== id || state.running) return false;
    if (!chat.messages.some((m) => m.role === "assistant" && m.fix === text))
      dispatch({ type: "toolError", id: chat.id, text });
    return true;
  }
  return (
    <LibraryProvider apps={apps} edit={edit} onFailure={onFailure}>
      {consent.dialog}
      <HealthProvider
        apps={sites}
        tabId={page?.tabId}
        state={state}
        scripts={scripts}
      >
        {screen()}
      </HealthProvider>
    </LibraryProvider>
  );
  function screen() {
    switch (view.screen) {
      case "settings":
        return (
          <SettingsView
            settings={settings}
            sources={sources}
            choose={choose}
            back={back}
          />
        );
      case "apps":
        return (
          <AppsView
            chats={state.chats}
            scripts={scripts}
            back={() => setView({ screen: "chat" })}
            open={(key) => setView({ screen: "app", key })}
            newChat={() => openChat()}
          />
        );
      case "app": {
        const app = apps[view.key];
        if (!app) {
          setView({ screen: "apps" });
          return null;
        }
        return (
          <AppView
            app={app}
            chats={state.chats}
            back={() => setView({ screen: "apps" })}
            openChat={(id) => openChat(id, view.key)}
            busy={!!state.running}
            canEdit={!state.api && state.status === "ready"}
            removeFeature={async (featureId) => {
              if (app.kind !== "site") return;
              const feature = app.features.find((f) => f.id === featureId);
              if (!feature || current.current.running || sending.current)
                return;
              sending.current = true;
              try {
                const text = `Remove the feature ${JSON.stringify(feature.name)} (id ${featureId}). Keep every other feature and verify the result.`;
                const sent = await start(
                  { ...state, active: undefined, draftApp: view.key },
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
            newChat={() => openChat(undefined, view.key)}
            removed={() => setView({ screen: "apps" })}
          />
        );
      }
      default:
        return (
          <ChatView
            key={state.active ?? state.draftApp ?? "draft"}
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
              settingsView: () => setView({ screen: "settings" }),
            }}
            windowId={windowId}
            state={state}
            app={scope}
            scripts={scripts}
            storageError={storageError}
            send={send}
            queue={queue}
            stop={stop}
            reconnect={connect}
            setProvider={choose}
            openApps={() => setView({ screen: "apps" })}
            openApp={(key) => setView({ screen: "app", key })}
            removeChat={(id) => {
              grants.current.delete(id);
              dispatch({ type: "remove", id });
            }}
            clearChats={() => {
              grants.current.clear();
              dispatch({ type: "clear" });
            }}
            openChat={openChat}
            newChat={() => openChat()}
          />
        );
    }
  }
}

async function mount() {
  const [{ chats, provider, settings }, window, apps] = await Promise.all([
    browser.storage.local.get(["chats", "provider", "settings"]),
    browser.windows.getCurrent(),
    readCatalog(),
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
      initialApps={apps}
      preferences={prefs}
      windowId={window.id!}
      saved={{
        ...initial,
        provider: chosen.provider,
        account: chosen.account,
        model: chosen.model,
        api: chosen.api,
        status: chosen.api ? "ready" : "connecting",
        access: saved[0]?.access ?? (chosen.api ? "restricted" : "full"),
        chats: saved,
        active: saved[0]?.id,
      }}
    />,
  );
}
void mount().catch((error) => {
  const root = document.getElementById("root")!;
  root.setAttribute("role", "alert");
  root.textContent = "Could not open your app library. " + error.message;
});
