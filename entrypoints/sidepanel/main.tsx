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
  // What each builder turn is writing and waiting to be allowed, by chat.
  const [writing, setWriting] = useState<Record<string, string>>({});
  const [approvals, setApprovals] = useState<(Approval & { chat: string })[]>(
    [],
  );
  const grants = useRef(new Map<string, Set<string>>());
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
  // The host runs one request per connection, so every turn has its own: a native
  // one for an agent, or the controller of a restricted build.
  const runs = useRef(
    new Map<
      string,
      {
        port?: ReturnType<typeof browser.runtime.connectNative>;
        controller?: AbortController;
        tabId?: number;
      }
    >(),
  );
  // Where each chat last worked, for follow-ups that send while it is off screen.
  const lastTab = useRef(new Map<string, number>());
  current.current = state;
  const appsRef = useRef(apps);
  appsRef.current = apps;

  // The panel's own connection only asks who is signed in.
  function connect() {
    port.current?.disconnect();
    dispatch({ type: "connecting" });
    try {
      const p = browser.runtime.connectNative(hostName);
      port.current = p;
      p.onMessage.addListener((event: Event) => {
        if (port.current === p && event.type !== "tool")
          dispatch({ ...event, chat: "" });
      });
      p.onDisconnect.addListener(() => {
        void browser.runtime.lastError;
        if (port.current === p) {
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
  function runTurn(
    id: string,
    context: Pick<
      ToolContext,
      "tabId" | "removal" | "draft" | "readVersions"
    >,
    request: Request,
  ) {
    const p = browser.runtime.connectNative(hostName);
    runs.current.set(id, { port: p, tabId: context.tabId });
    const live = () => runs.current.get(id)?.port === p;
    const over = () => {
      runs.current.delete(id);
      consent.cancel(id);
    };
    p.onMessage.addListener(async (event: Event) => {
      if (!live()) return;
      if (event.type !== "tool") {
        dispatch({ ...event, chat: id });
        if (
          event.type === "done" ||
          event.type === "cancelled" ||
          event.type === "error"
        ) {
          over();
          p.disconnect();
        }
        return;
      }
      const reply = await runTool(event.name, event.input, {
        ...context,
        ...consent.for(id),
        onDeleted: (kind, app) =>
          dispatch({ type: "unlink", key: appKey({ kind, id: app }) }),
        onEvidence: (detail) =>
          dispatch({
            type: "activity",
            chat: id,
            name: "app_evidence",
            detail,
          }),
        onSaved: (app) =>
          dispatch({ type: "link", id, key: siteKey(app.id) }),
      });
      if (!live()) return;
      if (event.name === "save_app" && reply.isError)
        dispatch({ type: "activity", chat: id, name: "app_rejected" });
      p.postMessage({
        type: "toolResult",
        id: event.id,
        ...reply,
      } satisfies Request);
    });
    p.onDisconnect.addListener(() => {
      void browser.runtime.lastError;
      if (!live()) return;
      over();
      dispatch({ type: "offline", chat: id });
    });
    p.postMessage(request);
  }
  // Closing the panel ends every turn.
  useEffect(
    () => () => {
      for (const run of runs.current.values()) {
        run.controller?.abort();
        run.port?.disconnect();
      }
      runs.current.clear();
    },
    [],
  );
  useEffect(() => {
    if (!state.api) connect();
    return () => {
      const old = port.current;
      port.current = null;
      old?.disconnect();
    };
  }, [state.provider, state.account ?? state.provider, state.api]);

  // Whether the chat on screen has a turn in progress.
  const working = () =>
    current.current.running.includes(current.current.active ?? "");
  function choose(choice: Selection, next: Settings = settings) {
    if (working()) return;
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
      if (!live) return;
      if (openApps) setView({ screen: "apps" });
      else if (openSettings) setView({ screen: "settings" });
      else if (typeof firstPrompt === "string") {
        const prefs = await getSettings();
        if (!live) return;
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
          !working() &&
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
  const lastTurn = useRef(state.running);
  useEffect(() => {
    const save = () =>
      void writeHistory(state.chats).then(
        () => setStorageError(false),
        () => setStorageError(true),
      );
    const starting = state.running !== lastTurn.current;
    lastTurn.current = state.running;
    if (!state.running.length || starting) return save();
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
    const chat = current.current.active;
    if (!chat || !runs.current.get(chat)?.controller) return;
    if (decision === "chat" && call.readOnly)
      grants.current.get(chat)?.add(grantKey(call));
    setApprovals((list) => list.filter((a) => a.id !== call.id));
    void decide(settings, call.id, decision !== "deny").catch((e) =>
      dispatch({ type: "notice", message: e.message }),
    );
  }
  function stop() {
    const chat = current.current.active ?? "";
    const run = runs.current.get(chat);
    consent.cancel(chat);
    if (run?.controller) run.controller.abort();
    else run?.port?.postMessage({ type: "cancel" } satisfies Request);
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
    runs.current.set(id, { controller });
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
        dispatch: (action) => dispatch({ ...action, chat: id } as typeof action),
        approval: (call) =>
          setApprovals((list) => [...list, { ...call, chat: id }]),
        writing: (text) => setWriting((all) => ({ ...all, [id]: text })),
      });
      dispatch({ type: "done", chat: id });
    } catch (e) {
      if (controller.signal.aborted)
        dispatch({ type: "cancelled", chat: id });
      else
        dispatch({ type: "error", chat: id, message: (e as Error).message });
    } finally {
      runs.current.delete(id);
      setWriting(({ [id]: _, ...rest }) => rest);
      setApprovals((list) => list.filter((a) => a.chat !== id));
    }
  }
  const sending = useRef(false);
  async function send(
    text: string,
    picks: Picked[] = [],
    retry = false,
    images: Image[] = [],
    into?: string,
  ) {
    let s = current.current;
    const background = !!into && into !== s.active;
    if (background) {
      // A queued follow-up answers with its own chat's model and access. A
      // restricted chat shares the page on screen, so it waits to be opened.
      const chat = s.chats.find((c) => c.id === into);
      if (!chat || chat.access === "restricted") return false;
      s = {
        ...s,
        ...selection(chat),
        access: chat.access,
        active: chat.id,
        draftApp: undefined,
      };
    }
    if (
      (s.active && s.running.includes(s.active)) ||
      sending.current ||
      (!background && s.status !== "ready")
    )
      return false;
    if (images.length && !s.api && !((s.host ?? 0) >= HOST_VERSION)) {
      dispatch({
        type: "notice",
        message:
          "Update the connector to send images: Settings, then Setup and permissions.",
      });
      return false;
    }
    if (!background) setPrefill("");
    if (s.access === "restricted") {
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
    if (!background && !port.current) return false;
    sending.current = true;
    try {
      return await start(s, text, picks, undefined, images, background);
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
    background = false,
  ) {
    const chat = s.chats.find((c) => c.id === s.active);
    const scope = appsRef.current[chat?.appKeys[0] ?? s.draftApp ?? ""];
    const app = scope?.kind === "site" ? scope : undefined;
    const worked = chat && lastTab.current.get(chat.id);
    const tab = background
      ? worked
        ? await browser.tabs.get(worked).catch(() => undefined)
        : undefined
      : (
          await browser.tabs
            .query({ active: true, windowId })
            .catch(() => [])
        )[0];
    if (background && !tab) return false;
    if (
      !background &&
      ((!selected && current.current.active !== s.active) ||
        current.current.access !== s.access)
    )
      return false;
    if (selected && (!app || !matchesUrl(app.matches, tab?.url)))
      throw new Error("Open a matching page to test this change.");
    const id = chat?.id ?? crypto.randomUUID();
    // Two agents clicking in one page would undo each other's work.
    if (
      [...runs.current].some(
        ([other, run]) => run.port && (other === id || run.tabId === tab?.id),
      )
    ) {
      dispatch({
        type: "notice",
        chat: background ? id : undefined,
        message:
          "Another chat is working in this tab. Switch tabs or wait for it.",
      });
      return false;
    }
    try {
      runTurn(
        id,
        {
          tabId: tab?.id,
          removal: selected,
          draft: {
            id: scope?.kind === "html" ? scope.id : undefined,
            saved: (key) => dispatch({ type: "link", id, key }),
          },
          readVersions: new Map(app ? [[app.id, app.updatedAt]] : []),
        },
        {
          type: "send",
          provider: s.provider,
          account: s.account,
          model: s.model,
          prompt: contextBlock(tab, scope, picks) + (text || imagesOnly),
          ...(images.length ? { images } : {}),
          system: systemPrompt,
          sessionId: chat?.sessionId,
        },
      );
    } catch {
      runs.current.delete(id);
      dispatch({ type: "offline" });
      return false;
    }
    if (tab?.id) lastTab.current.set(id, tab.id);
    if (selected) openChat(undefined, siteKey(selected.appId));
    dispatch({
      type: "start",
      id,
      prompt: text,
      picks,
      images,
      background,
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
  // Chats whose next follow-up goes even though the turn was stopped for it.
  const forced = useRef(new Set<string>());
  const lastRunning = useRef<string[]>([]);
  const queued = (state.active && queues[state.active]) || [];
  function setQueued(
    change: (list: Queued[]) => Queued[],
    id = current.current.active,
  ) {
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
  async function sendQueued(id: string, chat = current.current.active) {
    const list = (chat && queues[chat]) || [];
    const at = list.findIndex((q) => q.id === id);
    const item = list[at];
    if (!chat || !item || sending.current) return;
    const background = chat !== current.current.active;
    // Picked elements can only be checked against the page on screen.
    if (item.picks.length && (background || item.url !== page?.url))
      return dispatch({
        type: "notice",
        chat,
        message:
          "The page changed since you queued this. Edit it and pick again.",
      });
    // Leave the queue at once, and come back to the same place if it can't be sent.
    setQueued((now) => now.filter((q) => q.id !== id), chat);
    if (!(await send(item.text, item.picks, false, item.images, chat)))
      setQueued(
        (now) => [...now.slice(0, at), item, ...now.slice(at)],
        chat,
      );
  }
  // A clean finish sends the next one. After Stop or an error the queue waits for you.
  useEffect(() => {
    const finished = lastRunning.current.filter(
      (id) => !state.running.includes(id),
    );
    lastRunning.current = state.running;
    for (const id of finished) {
      const now = forced.current.delete(id);
      const reply = state.chats.find((c) => c.id === id)?.messages.at(-1);
      const clean =
        reply?.role === "assistant" && !reply.stopped && !reply.failed;
      const next = queues[id]?.[0];
      if (next && (now || clean)) void sendQueued(next.id, id);
    }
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
        forced.current.add(current.current.active ?? "");
        stop();
      }
    },
    remove: (id: string) => setQueued((list) => list.filter((q) => q.id !== id)),
    move,
    clear: () => setQueued(() => []),
    sendNow(id: string) {
      if (!working()) return void sendQueued(id);
      move(id, 0);
      forced.current.add(current.current.active ?? "");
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
    if (!chat || chat.appKeys[0] !== id || state.running.includes(chat.id))
      return false;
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
            busy={state.running.length > 0}
            canEdit={!state.api && state.status === "ready"}
            removeFeature={async (featureId) => {
              if (app.kind !== "site") return;
              const feature = app.features.find((f) => f.id === featureId);
              if (
                !feature ||
                current.current.running.length ||
                sending.current
              )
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
              writing: writing[state.active ?? ""] ?? "",
              approval: approvals.find((a) => a.chat === state.active),
              asking: approvals.map((a) => a.chat),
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
