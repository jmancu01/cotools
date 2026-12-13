import { HOST_VERSION } from "../../extension/host-version.js";
import type { Image } from "../../shared/protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { subscribe, type Connection } from "../../shared/chat/client";
import {
  pageAddress,
  fingerprint,
  type Command,
  type Live,
  type Decision,
} from "../../shared/chat/protocol";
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
  type Action,
  type Pending,
  selection,
  sameAccount,
} from "./state";

import { currentPage, type ToolContext } from "./tools";

import { ChatView, type ComposerDraft } from "./Chat";
import { AppsView } from "./Apps";
import { AppPanel } from "./AppPanel";
import { getSettings, saveSettings } from "../../extension/connect.js";
import { nativeStatus } from "../../extension/ai.js";
import { type Approval } from "./builder";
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
import { ConsentDialog } from "./AppConsent";
import "../../extension/ui/ui.css";
import "../../extension/kit.css";
import "./panel.css";
import "../../extension/connect.css";
import "../../extension/panel.css";
import "./style.css";

// Opened from the keyboard: no movement (panel.css).
addEventListener(
  "keydown",
  () => document.documentElement.setAttribute("data-still", ""),
  true,
);
addEventListener(
  "pointerdown",
  () => document.documentElement.removeAttribute("data-still"),
  true,
);

type View =
  | { screen: "chat" }
  | { screen: "settings" }
  | { screen: "apps" };

function Root({
  saved,
  windowId,
  initialTabId,
  preferences,
  initialApps,
}: {
  initialApps: CatalogApp[];
  saved: State;
  windowId: number;
  initialTabId?: number;
  preferences: Settings;
}) {
  const [settings, setSettings] = useState(preferences);
  const sources = useAccounts();
  // Loaded with the panel, so the model button and menu are right before anyone opens them.
  useEffect(() => void sources.refresh(), []);
  const [prefill, setPrefill] = useState("");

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
  const [state, setState] = useState(saved);
  const current = useRef(saved);
  // A session event and completion can arrive in the same React batch.
  function dispatch(action: Action & { chatId?: string }) {
    current.current = reducer(current.current, action);
    setState(current.current);
  }
  const busy = !!state.active && state.running.has(state.active);
  const drafts = useRef(new Map<string, ComposerDraft>());
  const byTab = useRef(new Map<number, string>());
  const [view, setView] = useState<View>({ screen: "chat" });
  const [details, setDetails] = useState(false);
  const [records, setRecords] = useState(initialApps);
  const apps = useMemo(
    () => Object.fromEntries(records.map((app) => [appKey(app), app])),
    [records],
  );
  const sites = useMemo(
    () => records.filter((a) => a.kind === "site"),
    [records],
  );
  const [scripts, setScripts] = useState(userScriptsAvailable);
  const [storageError, setStorageError] = useState(false);
  const appsRef = useRef(apps);
  appsRef.current = apps;

  const probe = useRef<AbortController | null>(null);
  function connect() {
    probe.current?.abort();
    const controller = new AbortController();
    probe.current = controller;
    dispatch({ type: "connecting" });
    const { provider, account } = current.current;
    void nativeStatus(provider, account, controller.signal).then(
      (event) => {
        if (!controller.signal.aborted) dispatch(event as Action);
      },
      (error) => {
        if (!controller.signal.aborted)
          dispatch({ type: "error", message: error.message });
      },
    );
  }
  useEffect(() => {
    if (!state.api) connect();
    return () => probe.current?.abort();
  }, [state.provider, state.account ?? state.provider, state.api]);

  function choose(choice: Selection, next: Settings = settings) {
    // Account changes from Settings start a draft, leaving the running chat alone.
    if (busy || state.chats.find((c) => c.id === state.active)?.queue?.length)
      openChat();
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
      if (!live || current.current.running.has(current.current.active ?? ""))
        return;
      if (openApps) setView({ screen: "apps" });
      else if (openSettings) setView({ screen: "settings" });
      else if (typeof firstPrompt === "string") {
        const prefs = await getSettings();
        if (!live || current.current.running.has(current.current.active ?? ""))
          return;
        if (prefs.provider)
          dispatch({ type: "provider", ...fromSettings(prefs) });
        openChat(
          undefined,
          undefined,
          firstMode === "tool" ? "restricted" : "full",
        );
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
          !current.current.running.has(current.current.active ?? "") &&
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
  }, [busy]);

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
    if (scripts) {
      void browser.runtime
        .sendMessage({ type: "resumePages" })
        .catch(console.warn);
      void syncScripts().catch((e) =>
        dispatch({ type: "notice", message: e.message }),
      );
    }
    const timer = setInterval(check, 1500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [scripts]);

  const [chatConnection, setChatConnection] =
    useState<Connection>("connecting");
  const client = useRef<ReturnType<typeof subscribe> | undefined>(undefined);
  const [progress, setProgress] = useState(new Map<string, Live>());
  const live = progress.get(state.active ?? "");
  const question = live?.questions[0];
  useEffect(() => {
    let mounted = false;
    const connection = subscribe((message) => {
      if (message.type === "change") return dispatch(message.action);
      if (message.type === "storage") return setStorageError(message.failed);
      if (message.type === "live") {
        setProgress((previous) => {
          const next = new Map(previous);
          if (message.live) next.set(message.id, message.live);
          else next.delete(message.id);
          return next;
        });
        return;
      }
      const s = current.current;
      const chats = new Map(s.chats.map((c) => [c.id, c]));
      for (const chat of message.changed) chats.set(chat.id, chat);
      const next = message.order.flatMap((id) => chats.get(id) ?? []);
      const running = new Map(
        message.live.map(([id, job]) => [id, job.target]),
      );
      const active =
        s.active && message.order.includes(s.active) ? s.active : undefined;
      current.current = { ...s, chats: next, active, running };
      if (!mounted && message.initial) {
        mounted = true;
        const waiting = message.live.find(
          ([, job]) => job.questions.length || job.approvals.length,
        );
        const linked = message.tabs?.find(([tab]) => tab === initialTabId)?.[1];
        const id = waiting?.[0] ?? linked ?? active ?? next[0]?.id;
        if (id && id !== active)
          current.current = reducer(current.current, { type: "open", id });
      }
      setState(current.current);
      setProgress(new Map(message.live));
      setStorageError(message.failed);
      if (message.tabs) byTab.current = new Map(message.tabs);
    }, setChatConnection);
    client.current = connection;
    return () => {
      client.current = undefined;
      connection.close();
    };
  }, []);
  async function request(command: Command) {
    if (!client.current) throw new Error("The chat service is disconnected.");
    await client.current.send(command);
  }
  function control(command: Command) {
    void request(command).catch((error) =>
      dispatch({ type: "notice", message: error.message }),
    );
  }
  function respond(question: string, decision: Decision) {
    if (state.active && live)
      control({
        type: "answer",
        id: state.active,
        turn: live.turn,
        question,
        decision,
      });
  }
  function answer(call: Approval, decision: Decision) {
    respond(call.id, decision);
  }
  function stop() {
    if (state.active && live)
      control({ type: "stop", id: state.active, turn: live.turn });
  }

  const sending = useRef(new Set<string>());
  async function send(
    text: string,
    picks: Picked[] = [],
    retry = false,
    images: Image[] = [],
    removal?: ToolContext["removal"],
    immediate = false,
  ) {
    const s = current.current;
    const id = removal ? undefined : s.active;
    const lock = id ?? "";
    if (
      sending.current.has(lock) ||
      s.status !== "ready" ||
      chatConnection !== "ready"
    )
      return false;
    if (images.length && !s.api && (s.host ?? 0) < HOST_VERSION) {
      dispatch({
        type: "notice",
        message:
          "Update the connector to send images: Settings, then Setup and permissions.",
      });
      return false;
    }
    const enqueue =
      !!id &&
      (s.running.has(id) ||
        (!retry && !!s.chats.find((c) => c.id === id)?.queue?.length));
    if (enqueue && retry) return false;
    sending.current.add(lock);
    try {
      const restricted = s.access === "restricted" && !removal;
      const share = !restricted || (attachment && !!page && scripts);
      const [tab] = share
        ? await browser.tabs.query({ active: true, windowId })
        : [];
      const stamp = tab ? await fingerprint(tab.url) : undefined;
      const now = current.current;
      if (
        s.active !== now.active ||
        s.draftApp !== now.draftApp ||
        !sameAccount(s, now) ||
        s.access !== now.access
      )
        return false;
      const target =
        tab?.id === undefined
          ? undefined
          : { tabId: tab.id, url: pageAddress(tab.url), fingerprint: stamp };
      if (
        share &&
        (!target ||
          ((restricted || picks.length) &&
            (target.tabId !== page?.tabId || target.url !== page?.url)))
      )
        throw new Error(
          "The active tab changed. Check the page and try again.",
        );
      if (removal) {
        const app = appsRef.current[siteKey(removal.appId)];
        if (app?.kind !== "site" || !matchesUrl(app.matches, tab?.url))
          throw new Error("Open a matching page to test this change.");
        openChat(undefined, siteKey(removal.appId), "full");
      }
      const item: Pending = {
        id: crypto.randomUUID(),
        text,
        picks: share ? picks : [],
        images,
        connectors: restricted ? connectors : [],
        target,
      };
      setPrefill("");
      const owner = id ?? crypto.randomUUID();
      if (target && /^https?:/.test(target.url))
        byTab.current.set(target.tabId, owner);
      const selected = current.current;
      await request({
        type: "send",
        id: owner,
        item,
        windowId,
        retry,
        removal,
        immediate: immediate && enqueue,
        queuedBehind: id && enqueue ? progress.get(id)?.turn : undefined,
        model: selected.model,
        draft: id
          ? undefined
          : {
              ...selection(selected),
              access: selected.access,
              key: selected.draftApp,
            },
      });
      if (
        !id &&
        !current.current.active &&
        current.current.draftApp === selected.draftApp
      )
        dispatch({ type: "open", id: owner });
      return true;
    } catch (error) {
      if (removal) throw error;
      dispatch({ type: "notice", message: (error as Error).message });
      return false;
    } finally {
      sending.current.delete(lock);
    }
  }

  function openChat(
    id?: string,
    key?: string,
    access: Access = current.current.api && !(key && isSiteKey(key))
      ? "restricted"
      : "full",
  ) {
    const draft = id ? drafts.current.get(id) : undefined;
    setPrefill("");
    setDetails(false);
    setConnectors(draft?.connectors ?? []);
    setAttachment(draft?.attachment ?? true);
    dispatch({ type: "open", id, key, access, native: settings.lastNative });
    if (id && key) control({ type: "focus", id, key });
    setView({ screen: "chat" });
  }

  // Only follow tabs that received a prompt. An unrelated
  // tab keeps the current conversation available for a cross-tab follow-up.
  useEffect(() => {
    function activate(info: { windowId: number; tabId: number }) {
      const id = byTab.current.get(info.tabId);
      const s = current.current;
      if (
        info.windowId !== windowId ||
        view.screen !== "chat" ||
        !s.active ||
        !id ||
        id === s.active ||
        !s.chats.some((c) => c.id === id)
      )
        return;
      openChat(id);
    }
    const forget = (tabId: number) => {
      byTab.current.delete(tabId);
    };
    browser.tabs.onActivated.addListener(activate);
    browser.tabs.onRemoved.addListener(forget);
    return () => {
      browser.tabs.onActivated.removeListener(activate);
      browser.tabs.onRemoved.removeListener(forget);
    };
  }, [view.screen, windowId]);

  const chat = state.chats.find((c) => c.id === state.active);
  const scope = apps[chat?.appKeys[0] ?? state.draftApp ?? ""];
  const back = () => setView({ screen: "chat" });

  // Bind controls to the chat shown when the user acted, even if the view
  // changes before an animation finishes or the worker acknowledges it.
  const queue = {
    items: chat?.queue ?? [],
    async remove(itemId: string) {
      if (!chat) return false;
      try {
        await request({ type: "discard", id: chat.id, itemId });
        return true;
      } catch (error) {
        dispatch({ type: "notice", message: (error as Error).message });
        return false;
      }
    },
    move(itemId: string, to: number) {
      if (chat) control({ type: "move", id: chat.id, itemId, to });
    },
    clear() {
      if (chat?.queue)
        control({
          type: "clearQueue",
          id: chat.id,
          itemIds: chat.queue.map((item) => item.id),
        });
    },
    sendNow(itemId: string) {
      if (chat)
        control({
          type: "resume",
          id: chat.id,
          itemId,
          windowId,
          turn: live?.turn,
        });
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
    if (!chat || chat.appKeys[0] !== id || busy) return false;
    if (!chat.messages.some((m) => m.role === "assistant" && m.fix === text))
      control({ type: "toolError", id: chat.id, text });
    return true;
  }
  return (
    <LibraryProvider apps={apps} edit={edit} onFailure={onFailure}>
      {question && view.screen === "chat" && (
        <ConsentDialog
          key={question.id}
          request={question.request}
          answer={(allow) => respond(question.id, allow ? "once" : "deny")}
        />
      )}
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
  function appPanel(app: CatalogApp) {
    const key = appKey(app);
    return (
      <AppPanel
        key={key}
        app={app}
        chats={state.chats.filter((c) => c.appKeys.includes(key))}
        openChat={(id) => openChat(id, key)}
        newChat={() => openChat(undefined, key)}
        busy={state.chats.some(
          (c) => state.running.has(c.id) && c.appKeys.includes(key),
        )}
        canEdit={
          !state.api &&
          state.status === "ready" &&
          chatConnection === "ready"
        }
        removeFeature={async (featureId) => {
          if (app.kind !== "site") return;
          const feature = app.features.find((f) => f.id === featureId);
          if (!feature) return;
          const text = `Remove the feature ${JSON.stringify(feature.name)} (id ${featureId}). Keep every other feature and verify the result.`;
          setDetails(false);
          if (
            !(await send(text, [], false, [], {
              appId: app.id,
              featureId,
              updatedAt: app.updatedAt,
            }))
          ) {
            setDetails(true);
            throw new Error("Connect the browser agent and try again.");
          }
        }}
        removed={() => {
          setDetails(false);
          setView({ screen: "apps" });
        }}
      />
    );
  }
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
            open={(key) => {
              edit(key);
              setDetails(true);
            }}
            newChat={() => openChat()}
          />
        );
      default:
        return (
          <ChatView
            key={state.active ?? state.draftApp ?? "draft"}
            options={{
              settings,
              sources,
              chatConnection,
              prefill,
              drafts: drafts.current,
              writing: live?.writing ?? "",
              approval: live?.approvals[0],
              waiting: [...progress]
                .filter(([, p]) => p.approvals.length || p.questions.length)
                .map(([id]) => id),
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
            send={(text, picks, retry, images, now) => {
              setDetails(false);
              return send(text, picks, retry, images, undefined, now);
            }}
            queue={queue}
            stop={stop}
            reconnect={connect}
            setProvider={choose}
            openApps={() => setView({ screen: "apps" })}
            details={details}
            setDetails={setDetails}
            appPanel={scope && appPanel(scope)}
            removeChat={(id) => {
              drafts.current.delete(id);
              control({ type: "remove", id });
            }}
            clearChats={() => {
              drafts.current.clear();
              byTab.current.clear();
              control({ type: "clear" });
            }}
            openChat={openChat}
            newChat={() => openChat()}
          />
        );
    }
  }
}

async function mount() {
  const [{ chats, provider }, settings, window, apps, [tab]] =
    await Promise.all([
      browser.storage.local.get(["chats", "provider"]),
      getSettings(),
      browser.windows.getCurrent(),
      readCatalog(),
      browser.tabs.query({ active: true, currentWindow: true }),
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
      initialTabId={tab?.id}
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
