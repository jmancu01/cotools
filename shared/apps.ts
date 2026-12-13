import type { Browser } from "wxt/browser";

// An app is CSS and/or JavaScript that Chrome injects into every page that
// matches its patterns. Apps are registered with the userScripts API, so they
// run on future visits without the bridge or a model call.
export type RunAt = "document_start" | "document_end" | "document_idle";
export type World = "USER_SCRIPT" | "MAIN";
export type Feature = { id: string; name: string };
type Revision = {
  version: number;
  features: Feature[];
  name: string;
  matches: string[];
  css: string;
  js: string;
  runAt: RunAt;
  world: World;
};
export type App = Revision & {
  id: string;
  previous?: Revision;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
};
export type AppChange = Partial<Omit<Revision, "version">> & {
  id?: string;
  enabled?: boolean;
};

// Keep identity, the pause switch and timestamps outside the undo slot.
function snapshot(app: App): Revision {
  const { version, features, name, matches, css, js, runAt, world } = app;
  return { version, features, name, matches, css, js, runAt, world };
}

export const userScriptsHelp =
  "Turn on “Allow User Scripts” for Tansy in chrome://extensions (Details), then try again.";

// Chrome documents a synchronous throw as the way to detect the user toggle.
export function userScriptsAvailable() {
  try {
    void browser.userScripts.getScripts().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

// run_js uses its own world so that eval-style compilation is allowed there.
export const runWorld = "tansy";
let configured: Promise<void> | undefined;
export function configureWorlds() {
  configured ??= Promise.all([
    browser.userScripts.configureWorld({ messaging: false }),
    browser.userScripts.configureWorld({
      worldId: runWorld,
      csp: "script-src 'self' 'unsafe-eval'; object-src 'self'",
      messaging: false,
    }),
  ]).then(
    () => {},
    (error) => {
      configured = undefined;
      throw error;
    },
  );
  return configured;
}

export async function listApps(): Promise<App[]> {
  const { apps } = await browser.storage.local.get("apps");
  return Array.isArray(apps)
    ? apps.map((app) => ({ version: 1, features: [], ...app }))
    : [];
}

// Adds, replaces or removes (empty css) the app's stylesheet in a document.
export function styleCode(id: string, css: string) {
  return `(() => {
  const styles = (globalThis.__tansyStyles ??= {});
  let sheet = styles[${JSON.stringify(id)}];
  const css = ${JSON.stringify(css)};
  if (!css.trim()) {
    if (sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    delete styles[${JSON.stringify(id)}];
    return;
  }
  if (!sheet) {
    sheet = styles[${JSON.stringify(id)}] = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  sheet.replaceSync(css);
})();`;
}

export function scriptCode(app: Pick<App, "id" | "name" | "js">) {
  return `(globalThis.__tansyErrors ??= {})[${JSON.stringify(app.id)}] = null;
(async () => {
${app.js}
})().catch((error) => {
  (globalThis.__tansyErrors ??= {})[${JSON.stringify(app.id)}] = String((error && error.stack) || error);
  console.error(${JSON.stringify("[Tansy] " + app.name + ":")}, error);
});`;
}

type Script = Browser.userScripts.RegisteredUserScript;
function scriptsFor(apps: App[]) {
  const scripts: Script[] = [];
  for (const app of apps) {
    if (!app.enabled) continue;
    if (app.css.trim())
      scripts.push({
        id: app.id + "-css",
        matches: app.matches,
        js: [{ code: styleCode(app.id, app.css) }],
        runAt: "document_start",
        world: "USER_SCRIPT",
      });
    if (app.js.trim())
      scripts.push({
        id: app.id + "-js",
        matches: app.matches,
        js: [{ code: scriptCode(app) }],
        runAt: app.runAt,
        world: app.world,
      });
  }
  return scripts;
}
const signature = (script: Script) =>
  JSON.stringify([
    script.matches,
    script.js?.map((source) => source.code),
    script.runAt ?? "document_idle",
    script.world ?? "USER_SCRIPT",
  ]);

// Apps have always used UUIDs with a CSS or JS suffix. Other registrations,
// including HTML page tools, belong to their own runtimes.
const appScriptId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-(?:css|js)$/i;

// Read storage under the same lock as edits. A startup sync must never apply
// an old snapshot after a save has completed in another extension context.
export async function syncScripts() {
  if (!userScriptsAvailable()) return false;
  await navigator.locks.request("tansy-apps", async () => {
    await reconcile(await listApps());
  });
  return true;
}

async function reconcile(apps: App[]) {
  await configureWorlds();
  const desired = scriptsFor(apps);
  const existing = new Map(
    (await browser.userScripts.getScripts()).map((s) => [s.id, s]),
  );
  const ids = new Set(desired.map((s) => s.id));
  const stale = [...existing.keys()].filter(
    (id) => appScriptId.test(id) && !ids.has(id),
  );
  const added = desired.filter((s) => !existing.has(s.id));
  const changed = desired.filter((s) => {
    const current = existing.get(s.id);
    return current && signature(current) !== signature(s);
  });
  if (changed.length) await browser.userScripts.update(changed);
  if (added.length) await browser.userScripts.register(added);
  if (stale.length) await browser.userScripts.unregister({ ids: stale });
}

async function commitApps(
  before: App[],
  next: App[],
  verify?: () => Promise<void>,
) {
  try {
    await reconcile(next);
    await verify?.();
    await browser.storage.local.set({ apps: next });
  } catch (error) {
    await reconcile(before).catch((rollbackError) =>
      console.warn("Tansy could not restore app registrations.", rollbackError),
    );
    throw new Error("App not saved. " + (error as Error).message);
  }
}

// Update the stylesheet in open tabs right away. JavaScript changes apply on
// the next page load.
export async function applyStyles(app: App, removed = false) {
  let tabs: Browser.tabs.Tab[] = [];
  try {
    tabs = await browser.tabs.query({ url: app.matches });
  } catch {
    return;
  }
  const css = removed || !app.enabled ? "" : app.css;
  await Promise.allSettled(
    tabs.map((tab) =>
      browser.userScripts.execute({
        target: { tabId: tab.id! },
        js: [{ code: styleCode(app.id, css) }],
        injectImmediately: true,
      }),
    ),
  );
}

type SaveOptions = {
  expectedUpdatedAt?: number;
  verify?: (candidate: App) => Promise<void>;
};

export function restoreApp(app: App) {
  return updateApp({ id: app.id }, { expectedUpdatedAt: app.updatedAt }, true);
}

export function saveApp(change: AppChange, options: SaveOptions = {}) {
  return updateApp(change, options, false);
}

async function updateApp(
  change: AppChange,
  options: SaveOptions,
  restore: boolean,
) {
  if (!userScriptsAvailable()) throw new Error(userScriptsHelp);
  return navigator.locks.request("tansy-apps", async () => {
    const apps = await listApps();
    const existing = change.id
      ? apps.find((a) => a.id === change.id)
      : undefined;
    if (change.id && !existing) throw new Error("No app has id " + change.id);
    if (
      options.expectedUpdatedAt !== undefined &&
      existing?.updatedAt !== options.expectedUpdatedAt
    )
      throw new Error(
        "This app changed. Review the latest version and try again.",
      );
    const now = Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1);
    const candidate: Revision = {
      version: existing?.version ?? 1,
      features: change.features ?? existing?.features ?? [],
      name: change.name?.trim() || existing?.name || "Untitled app",
      matches: change.matches ?? existing?.matches ?? [],
      css: change.css ?? existing?.css ?? "",
      js: change.js ?? existing?.js ?? "",
      runAt: change.runAt ?? existing?.runAt ?? "document_idle",
      world: change.world ?? existing?.world ?? "USER_SCRIPT",
    };
    const saved = existing?.previous;
    if (restore && !saved) throw new Error("No previous version.");
    const prior = existing && snapshot(existing);
    const edited = prior && JSON.stringify(prior) !== JSON.stringify(candidate);
    if (edited)
      candidate.version =
        Math.max(prior.version, existing?.previous?.version ?? 0) + 1;
    const app: App = {
      ...(restore && saved ? saved : candidate),
      id: existing?.id ?? crypto.randomUUID(),
      previous: restore || edited ? prior : existing?.previous,
      enabled: change.enabled ?? existing?.enabled ?? true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    if (
      !Array.isArray(app.matches) ||
      !app.matches.length ||
      app.matches.some(
        (pattern) => typeof pattern !== "string" || !pattern.trim(),
      )
    )
      throw new Error("Pass at least one URL match pattern in matches.");
    const next = existing
      ? apps.map((a) => (a.id === app.id ? app : a))
      : [...apps, app];
    const { verify } = options;
    await commitApps(apps, next, verify && (() => verify(app)));
    if (
      existing &&
      JSON.stringify(existing.matches) !== JSON.stringify(app.matches)
    )
      await applyStyles(existing, true);
    await applyStyles(app);
    return app;
  });
}

export async function deleteApp(id: string) {
  if (!userScriptsAvailable()) throw new Error(userScriptsHelp);
  return navigator.locks.request("tansy-apps", async () => {
    const apps = await listApps();
    const app = apps.find((a) => a.id === id);
    if (!app) throw new Error("No app has id " + id);
    const next = apps.filter((a) => a.id !== id);
    await commitApps(apps, next);
    await applyStyles(app, true);
    return app;
  });
}

// Chrome match patterns: scheme://host/path with * wildcards.
export function matchesUrl(patterns: string[], url: string | undefined) {
  if (!url) return false;
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  const scheme = target.protocol.slice(0, -1);
  return patterns.some((pattern) => {
    if (pattern === "<all_urls>")
      return ["http", "https", "file", "ws", "wss"].includes(scheme);
    const parts = /^([^:]+):\/\/([^/]*)(\/.*)$/.exec(pattern);
    if (!parts) return false;
    const [, s, host = "", path = "/"] = parts;
    if (s === "*" ? !["http", "https"].includes(scheme) : s !== scheme)
      return false;
    const name = host.includes(":") ? target.host : target.hostname;
    if (host !== "*") {
      if (host.startsWith("*.")) {
        const base = host.slice(2);
        if (name !== base && !name.endsWith("." + base)) return false;
      } else if (name !== host) return false;
    }
    const glob = path
      .split("*")
      .map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");
    return new RegExp("^" + glob + "$").test(target.pathname + target.search);
  });
}
