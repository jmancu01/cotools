import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { CatalogApp } from "../../shared/catalog";
import { checkSdkApp } from "./tool-store";
import type { App, Feature } from "../../shared/apps";
import {
  describeEvidence,
  healthKey,
  type Health,
  type Report,
} from "../../shared/feature-checks";
import type { State } from "./state";
import {
  decision,
  incident,
  preferenceKey,
  repair,
  setPreference,
  type Preference,
} from "./repair";
import "./health.css";

type Item = { app: App; report?: Report; pref: Preference };
type Choice = "yes" | "no" | "always";
type HealthState = {
  items: Item[];
  tabId?: number;
  ready: boolean;
  working?: string;
  notice?: { appId: string; message: string };
  choose: (item: Item, choice: Choice) => void;
  clear: () => void;
  stop: () => void;
};
const Context = createContext<HealthState | null>(null);
export const useHealth = () => useContext(Context)!;

export function HealthProvider({
  children,
  apps,
  tabId,
  state,
  scripts,
}: {
  children: ReactNode;
  apps: App[];
  tabId?: number;
  state: State;
  scripts: boolean;
}) {
  const [snapshot, setSnapshot] = useState<{ tabId?: number; items: Item[] }>({
    items: [],
  });
  const [working, setWorking] = useState<string>();
  const [notice, setNotice] = useState<HealthState["notice"]>();
  const task = useRef<AbortController | null>(null);
  const ready =
    scripts &&
    !state.api &&
    !state.running &&
    state.status === "ready" &&
    !working;
  useEffect(() => {
    let rev = 0;
    const key = tabId && healthKey(tabId);
    const prefs = apps.map((a) => preferenceKey(a.id));
    const read = async () => {
      const id = ++rev;
      const stored = await browser.storage.local.get(prefs);
      const reports =
        key && scripts
          ? ((await browser.storage.session.get(key))[key] as Health)
          : undefined;
      if (id === rev)
        setSnapshot({
          tabId,
          items: apps.map((app) => {
            const report = reports?.[app.id];
            return {
              app,
              report:
                app.enabled && report?.updatedAt === app.updatedAt
                  ? report
                  : undefined,
              pref: (stored[preferenceKey(app.id)] ?? {}) as Preference,
            };
          }),
        });
    };
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (
        (area === "session" && key && key in changes) ||
        (area === "local" && prefs.some((k) => k in changes))
      )
        void read();
    };
    browser.storage.onChanged.addListener(changed);
    void read();
    return () => {
      rev++;
      browser.storage.onChanged.removeListener(changed);
    };
  }, [apps, tabId, scripts]);

  const items = useMemo(
    () =>
      snapshot.tabId === tabId
        ? snapshot.items.filter((item) => apps.includes(item.app))
        : [],
    [snapshot, tabId, apps],
  );
  const stop = () => task.current?.abort();
  useEffect(
    () => stop,
    [tabId, state.running, state.provider, state.account, state.api, scripts],
  );
  useEffect(() => {
    setNotice(undefined);
  }, [tabId]);
  const launch = async ({ app, report }: Item, choice: Choice | "auto") => {
    if (!report || !tabId || task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setWorking(app.id);
    setNotice(undefined);
    try {
      if (choice === "no") {
        await setPreference(app, { dismissed: incident(report) });
        return;
      }
      if (choice === "always") await setPreference(app, { mode: "always" });
      await repair(
        app,
        report,
        tabId,
        state,
        choice === "auto",
        controller.signal,
      );
      setNotice({
        appId: app.id,
        message: "Repair saved. Review the results or undo in Apps.",
      });
    } catch (error) {
      setNotice({
        appId: app.id,
        message: controller.signal.aborted
          ? "Repair cancelled."
          : (error as Error).message,
      });
    } finally {
      task.current = null;
      setWorking(undefined);
    }
  };
  useEffect(() => {
    if (!ready || !tabId) return;
    const next = items.find(
      ({ app, report, pref }) =>
        app.id !== notice?.appId && report && decision(report, pref) === "auto",
    );
    if (next) void launch(next, "auto");
  }, [items, ready, notice, tabId]);
  return (
    <Context.Provider
      value={{
        items,
        tabId,
        ready,
        working,
        notice,
        choose: launch,
        clear: () => setNotice(undefined),
        stop,
      }}
    >
      {children}
    </Context.Provider>
  );
}

export function FeatureStatus({
  app,
  feature,
}: {
  app: App;
  feature: Feature;
}) {
  const report = useHealth().items.find(
    (item) => item.app.id === app.id,
  )?.report;
  const result = report?.results.find((r) => r.id === feature.id);
  if (!app.enabled) return null;
  return (
    <small className="feature-status" data-result={result?.status}>
      {result
        ? describeEvidence(result)
        : feature.check
          ? "Not checked on this page"
          : "No local check"}
    </small>
  );
}

export function RepairNotice({ app }: { app?: App }) {
  const { items, ready, working, notice, choose, clear, stop } = useHealth();
  const relevant = app ? items.filter((item) => item.app.id === app.id) : items;
  if (notice && relevant.some((i) => i.app.id === notice.appId))
    return (
      <div className="health-note" role="status">
        {notice.message}{" "}
        <button type="button" className="link" onClick={clear}>
          Dismiss
        </button>
      </div>
    );
  if (working) {
    const current = relevant.find((item) => item.app.id === working);
    return current ? (
      <div className="health-note" role="status">
        Repairing {current.app.name}…{" "}
        <button type="button" className="link" onClick={stop}>
          Cancel
        </button>
      </div>
    ) : null;
  }
  const item = relevant.find(
    (i) =>
      i.report &&
      i.report.failures >= 3 &&
      (app || decision(i.report, i.pref) === "ask"),
  );
  if (!item?.report) return null;
  const { report, pref } = item;
  const failed = report.results.filter((r) => r.status === "failed");
  const names = item.app.features
    .filter((f) => failed.some((r) => r.id === f.id))
    .map((f) => f.name);
  const ask = decision(report, pref) === "ask";
  return (
    <div className="health-note" role="group" aria-label="Repair options">
      <strong>
        {item.app.name} ·{" "}
        {report.runtimeError ? "Script error" : names.join(", ")}
      </strong>
      <p>
        {ask ? "Repair with AI?" : "Needs attention."} This shares app code and
        check results and reloads this tab.
      </p>
      <div data-ui="row">
        <button
          type="button"
          data-ui="button"
          data-size="small"
          disabled={!ready}
          onClick={() => choose(item, "yes")}
        >
          {ask ? "Yes" : "Repair with AI"}
        </button>
        {ask && (
          <>
            <button
              type="button"
              data-ui="button"
              data-size="small"
              data-variant="ghost"
              onClick={() => choose(item, "no")}
            >
              No
            </button>
            <button
              type="button"
              data-ui="button"
              data-size="small"
              data-variant="ghost"
              disabled={!ready}
              onClick={() => choose(item, "always")}
            >
              Always for this app
            </button>
          </>
        )}
      </div>
      {!ready && <small>Requires an idle, connected browser agent.</small>}
    </div>
  );
}

export function RepairSettings({ app }: { app: App }) {
  const { items, working } = useHealth();
  const item = items.find((i) => i.app.id === app.id);
  if (!item) return null;
  return (
    <>
      <RepairNotice app={app} />
      <label className="repair-setting">
        AI repairs
        <select
          aria-label="AI repairs"
          value={item.pref.mode ?? "ask"}
          disabled={!!working}
          onChange={(e) => {
            void setPreference(app, {
              mode: e.target.value as Preference["mode"],
              dismissed: "",
            });
          }}
        >
          <option value="ask">Ask me</option>
          <option value="always">Always for this app</option>
          <option value="never">Manual only</option>
        </select>
      </label>
      <p className="note">
        Automatic repairs share app code and check results with your AI and
        reload the active tab while the panel is open.
      </p>
    </>
  );
}

export function CheckNow({ app }: { app: CatalogApp }) {
  const { tabId, working } = useHealth();
  const [state, setState] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setState(""), [app.updatedAt, tabId]);
  if (
    app.kind === "site" &&
    (!app.enabled || (!app.js && !app.features.some((f) => f.check)))
  )
    return null;
  async function run() {
    setBusy(true);
    try {
      if (app.kind === "html") {
        setState(await checkSdkApp(app));
        return;
      }
      const reports = (await browser.runtime.sendMessage({
        to: "app-monitor",
        tabId,
      })) as Health;
      if (reports?.[app.id]?.updatedAt !== app.updatedAt) throw new Error();
      setState(reports[app.id]?.runtimeError ? "Script error" : "Checked now");
    } catch (e) {
      setState(
        app.kind === "html"
          ? (e as Error).message
          : "Open or reload a matching page to check this app.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div data-ui="row">
      <button
        type="button"
        data-ui="button"
        data-size="small"
        data-variant="ghost"
        disabled={(app.kind === "site" && !tabId) || busy || !!working}
        onClick={() => void run()}
      >
        Check now
      </button>
      <small aria-live="polite">{state}</small>
    </div>
  );
}
