import type { Browser } from "wxt/browser";
import type { ToolContent, ToolReply } from "../../shared/protocol";
import {
  formatControls,
  formatInspect,
  formatObservation,
  type ControlList,
  type InspectResult,
  type Observation,
  type Picked,
} from "../../shared/inspection";
import {
  configureWorlds,
  deleteApp,
  listApps,
  matchesUrl,
  runWorld,
  saveApp,
  userScriptsAvailable,
  userScriptsHelp,
  type App,
  type AppChange,
} from "../../shared/apps";

type Tab = Browser.tabs.Tab;
export type ToolContext = { windowId: number; onSaved: (app: App) => void };

const maxText = 100_000;
const text = (value: string): ToolContent => ({
  type: "text",
  text:
    value.length > maxText
      ? value.slice(0, maxText) +
        "\n… truncated " +
        (value.length - maxText) +
        " characters. Return less data."
      : value,
});

async function activeTab(windowId: number): Promise<Tab> {
  const [tab] = await browser.tabs.query({ active: true, windowId });
  if (tab?.id === undefined) throw new Error("No active tab.");
  return tab;
}

function requireUserScripts() {
  if (!userScriptsAvailable()) throw new Error(userScriptsHelp);
  return configureWorlds();
}

async function screenshot(windowId: number): Promise<ToolContent[]> {
  const tab = await activeTab(windowId);
  const url = await browser.tabs.captureVisibleTab(windowId, {
    format: "png",
  });
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  // Scale to CSS pixels so image coordinates match the page's coordinates.
  const scale = Math.min(
    1,
    (tab.width || bitmap.width) / bitmap.width,
    1600 / Math.max(bitmap.width, bitmap.height),
  );
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
  const blob = await canvas.convertToBlob({
    type: "image/jpeg",
    quality: 0.82,
  });
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return [
    { type: "image", data, mimeType: "image/jpeg" },
    text(
      `Active tab: ${tab.url} — ${JSON.stringify(tab.title ?? "")}. Image ${width}×${height} px; viewport ${tab.width}×${tab.height} CSS px.`,
    ),
  ];
}

const serializer = `const __serialize = (value) => {
  if (value === undefined) return "undefined";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, (key, item) => {
      if (item instanceof Element) {
        const html = item.outerHTML;
        return html.length > 3000 ? html.slice(0, 3000) + "…" : html;
      }
      if (item instanceof NodeList || item instanceof HTMLCollection) return Array.from(item);
      if (item instanceof Map) return Object.fromEntries(item);
      if (item instanceof Set) return Array.from(item);
      if (typeof item === "function") return String(item);
      if (typeof item === "bigint") return String(item);
      return item;
    }, 2) ?? String(value);
  } catch {
    return String(value);
  }
};
const __error = (error) => String((error && error.stack) || error);`;

// The isolated world compiles the code itself so syntax errors are reported
// and a bare expression returns its value.
function isolatedRunner(code: string) {
  return `(async () => {
${serializer}
  try {
    const AsyncFunction = (async () => {}).constructor;
    const source = ${JSON.stringify(code)};
    let run;
    try {
      run = new AsyncFunction("return (" + source + "\\n)");
    } catch {
      run = new AsyncFunction(source);
    }
    return { ok: true, value: __serialize(await run()) };
  } catch (error) {
    return { ok: false, value: __error(error) };
  }
})()`;
}

// The page's CSP may block eval in the main world, so inline the code.
function mainRunner(code: string) {
  return `(async () => {
${serializer}
  try {
    const value = await (async () => {
${code}
    })();
    return { ok: true, value: __serialize(value) };
  } catch (error) {
    return { ok: false, value: __error(error) };
  }
})()`;
}

async function execute<T>(
  tab: Tab,
  code: string,
  world: "MAIN" | "USER_SCRIPT" = "USER_SCRIPT",
  worldId?: string,
) {
  await requireUserScripts();
  const [result] = await browser.userScripts.execute<T>({
    target: { tabId: tab.id! },
    js: [{ code }],
    world,
    ...(world === "USER_SCRIPT" && worldId ? { worldId } : {}),
    injectImmediately: true,
  });
  if (!result) throw new Error("The script did not run in " + tab.url);
  if (result.error) throw new Error(result.error);
  return result.result;
}

async function runJs(windowId: number, input: Record<string, unknown>) {
  if (typeof input.code !== "string") throw new Error("Pass code.");
  const tab = await activeTab(windowId);
  const main = input.world === "MAIN";
  const result = await execute<{ ok: boolean; value: string }>(
    tab,
    main ? mainRunner(input.code) : isolatedRunner(input.code),
    main ? "MAIN" : "USER_SCRIPT",
    runWorld,
  );
  if (!result || typeof result.value !== "string")
    throw new Error(
      "The script did not return. Check it for syntax errors" +
        (main ? " (MAIN world)." : "."),
    );
  if (!result.ok) throw new Error(result.value);
  return [text(result.value)];
}

function waitForLoad(tabId: number, start: () => Promise<unknown>) {
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const listener = (id: number, change: { status?: string }) => {
      if (id === tabId && change.status === "complete") finish();
    };
    function finish() {
      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(listener);
      resolve();
    }
    browser.tabs.onUpdated.addListener(listener);
    timer = setTimeout(finish, 30_000);
    start().catch((error) => {
      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(listener);
      reject(error);
    });
  });
}

async function describeTab(tabId: number) {
  const tab = await browser.tabs.get(tabId);
  return `Active tab: ${tab.url} — ${JSON.stringify(tab.title ?? "")} (${tab.status === "complete" ? "loaded" : "still loading"}).`;
}

async function navigate(windowId: number, input: Record<string, unknown>) {
  const tab = await activeTab(windowId);
  const tabId = tab.id!;
  if (typeof input.url === "string" && input.url.trim()) {
    let url = input.url.trim();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = "https://" + url;
    await waitForLoad(tabId, () => browser.tabs.update(tabId, { url }));
  } else if (input.action === "back")
    await waitForLoad(tabId, () => browser.tabs.goBack(tabId));
  else if (input.action === "forward")
    await waitForLoad(tabId, () => browser.tabs.goForward(tabId));
  else if (input.action === "reload")
    await waitForLoad(tabId, () => browser.tabs.reload(tabId));
  else throw new Error("Pass url or action.");
  return [text(await describeTab(tabId))];
}

// The inspector (entrypoints/inspector.ts) shares the run_js world, so it is
// injected once per document and stays available to later calls.
async function inspector<T>(tab: Tab, method: string, input: unknown = {}) {
  await requireUserScripts();
  try {
    await browser.userScripts.execute({
      target: { tabId: tab.id! },
      js: [{ file: "inspector.js" }],
      world: "USER_SCRIPT",
      worldId: runWorld,
      injectImmediately: true,
    });
  } catch (error) {
    throw new Error(
      `Cotools cannot run in ${tab.url || "this tab"}: ${(error as Error).message}`,
    );
  }
  const result = await execute<T | { failure: string }>(
    tab,
    `globalThis.__cotools.${method}(${JSON.stringify(input)})`,
    "USER_SCRIPT",
    runWorld,
  );
  if (
    result &&
    typeof result === "object" &&
    typeof (result as { failure?: unknown }).failure === "string"
  )
    throw new Error((result as { failure: string }).failure);
  return result as T;
}

const optional = (input: Record<string, unknown>, key: string) => {
  const value = input[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new Error(key + " must be text.");
  return value;
};
const number = (input: Record<string, unknown>, key: string) =>
  typeof input[key] === "number" ? input[key] : undefined;

// Observations stay in memory while the panel is open, for compare_to.
const observations = new Map<string, string[]>();

async function observeTool(windowId: number, input: Record<string, unknown>) {
  const tab = await activeTab(windowId);
  const compareTo = optional(input, "compare_to");
  const reference = compareTo ? observations.get(compareTo) : undefined;
  if (compareTo && !reference)
    throw new Error(
      `There is no observation ${compareTo}. Observations last while the side panel is open.`,
    );
  let result: Observation;
  try {
    result = await inspector<Observation>(tab, "observe", {
      selector: optional(input, "selector"),
      click: optional(input, "click"),
      js: optional(input, "js"),
      until: optional(input, "until"),
      wait: number(input, "wait"),
      limit: number(input, "limit"),
    });
  } catch (error) {
    // A click that loads a new document ends the observation with it.
    const now = await browser.tabs.get(tab.id!).catch(() => undefined);
    if (now && now.url !== tab.url)
      throw new Error(
        `The action loaded a new page (${now.url}), so its changes cannot be compared. Take a screenshot or inspect the new page.`,
      );
    throw error;
  }
  const id = "o" + (observations.size + 1);
  observations.set(id, result.fingerprint);
  return [
    text(
      formatObservation(
        id,
        result,
        compareTo && reference ? { to: compareTo, reference } : undefined,
      ),
    ),
  ];
}

// The element picker, started from the chat composer.
export type PickSession = {
  result: Promise<Picked | null>;
  cancel: () => void;
  step: (direction: "up" | "down") => void;
  confirm: () => void;
};
export async function startPick(windowId: number): Promise<PickSession> {
  const tab = await activeTab(windowId);
  const tabId = tab.id!;
  if (!/^(https?|file):/.test(tab.url ?? ""))
    throw new Error("Chrome does not let extensions select elements here.");
  const call = (method: string, input?: unknown) =>
    inspector<unknown>(tab, method, input);
  // Leaving the tab or loading another page ends the selection.
  let stop = () => {};
  const interrupted = new Promise<null>((resolve) => {
    const updated = (id: number, change: { status?: string }) => {
      if (id === tabId && change.status === "loading") resolve(null);
    };
    const activated = (info: { tabId: number; windowId: number }) => {
      if (info.windowId === windowId && info.tabId !== tabId) resolve(null);
    };
    const removed = (id: number) => {
      if (id === tabId) resolve(null);
    };
    browser.tabs.onUpdated.addListener(updated);
    browser.tabs.onActivated.addListener(activated);
    browser.tabs.onRemoved.addListener(removed);
    stop = () => {
      browser.tabs.onUpdated.removeListener(updated);
      browser.tabs.onActivated.removeListener(activated);
      browser.tabs.onRemoved.removeListener(removed);
      resolve(null);
    };
  });
  const picked = call("pick").then(
    (value) => (value as Picked | null) ?? null,
    () => null,
  );
  const result = Promise.race([picked, interrupted]).finally(() => {
    stop();
    void call("cancelPick").catch(() => {});
  });
  return {
    result,
    cancel: () => stop(),
    step: (direction) => void call("pickStep", direction).catch(() => {}),
    confirm: () => void call("pickConfirm").catch(() => {}),
  };
}

const withoutHash = (url = "") => url.replace(/#.*$/, "");
export async function highlight(windowId: number, picked: Picked | null) {
  if (!userScriptsAvailable()) return;
  const tab = await activeTab(windowId).catch(() => undefined);
  if (!tab || !/^(https?|file):/.test(tab.url ?? "")) return;
  if (picked && withoutHash(tab.url) !== withoutHash(picked.url)) return;
  await inspector(
    tab,
    "highlight",
    picked && {
      selector:
        picked.all && picked.similar
          ? picked.similar.selector
          : picked.selector,
      all: !!(picked.all && picked.similar),
    },
  ).catch(() => {});
}

const runAts = ["document_start", "document_end", "document_idle"];
function appChange(input: Record<string, unknown>): AppChange {
  const change: AppChange = {};
  const string = (key: "id" | "name" | "css" | "js") => {
    if (input[key] === undefined) return;
    if (typeof input[key] !== "string") throw new Error(key + " must be text.");
    change[key] = input[key] as string;
  };
  string("id");
  string("name");
  string("css");
  string("js");
  if (input.matches !== undefined) {
    const matches =
      typeof input.matches === "string" ? [input.matches] : input.matches;
    if (!Array.isArray(matches) || !matches.every((m) => typeof m === "string"))
      throw new Error("matches must be a list of match patterns.");
    change.matches = matches;
  }
  if (input.runAt !== undefined) {
    if (!runAts.includes(input.runAt as string))
      throw new Error("runAt must be one of " + runAts.join(", "));
    change.runAt = input.runAt as App["runAt"];
  }
  if (input.world !== undefined) {
    if (input.world !== "MAIN" && input.world !== "USER_SCRIPT")
      throw new Error("world must be MAIN or USER_SCRIPT.");
    change.world = input.world;
  }
  if (input.enabled !== undefined) change.enabled = input.enabled === true;
  return change;
}

async function save(context: ToolContext, input: Record<string, unknown>) {
  const change = appChange(input);
  const tab = await activeTab(context.windowId);
  // Report syntax errors before Chrome registers a script that cannot run.
  if (change.js?.trim() && /^https?:/.test(tab.url ?? "")) {
    await requireUserScripts();
    const problem = await execute<string | null>(
      tab,
      `(() => { try { new (async () => {}).constructor(${JSON.stringify(change.js)}); return null; } catch (error) { return String(error); } })()`,
      "USER_SCRIPT",
      runWorld,
    ).catch(() => null);
    if (problem)
      throw new Error("The app's JavaScript does not parse: " + problem);
  }
  const app = await saveApp(change);
  context.onSaved(app);
  const lines = [
    `Saved app ${JSON.stringify(app.name)} (id ${app.id}, ${app.enabled ? "enabled" : "disabled"}) for ${app.matches.join(", ")}.`,
  ];
  if (
    input.reload !== false &&
    app.enabled &&
    matchesUrl(app.matches, tab.url)
  ) {
    await waitForLoad(tab.id!, () => browser.tabs.reload(tab.id!));
    // document_idle can run shortly after the load event.
    await new Promise((resolve) => setTimeout(resolve, 700));
    lines.push(
      "Reloaded the active tab with the saved app. " +
        (await describeTab(tab.id!)),
    );
    if (app.js.trim()) {
      const error = await execute<string | null>(
        tab,
        `globalThis.__cotoolsErrors?.[${JSON.stringify(app.id)}] ?? null`,
        app.world,
      ).catch(() => null);
      lines.push(
        error
          ? "The app's JavaScript threw: " + error
          : "No startup error was recorded for the app's JavaScript.",
      );
    }
    lines.push("Take a screenshot to verify the result.");
  } else if (app.enabled)
    lines.push(
      matchesUrl(app.matches, tab.url)
        ? "The active tab was not reloaded."
        : "The active tab (" +
            tab.url +
            ") does not match, so nothing changed here.",
    );
  return [text(lines.join("\n"))];
}

export async function runTool(
  name: string,
  input: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolReply> {
  try {
    switch (name) {
      case "screenshot":
        return { content: await screenshot(context.windowId) };
      case "run_js":
        return { content: await runJs(context.windowId, input) };
      case "navigate":
        return { content: await navigate(context.windowId, input) };
      case "list_controls": {
        const tab = await activeTab(context.windowId);
        const list = await inspector<ControlList>(tab, "controls", {
          within: optional(input, "within"),
          query: optional(input, "query"),
          limit: number(input, "limit"),
        });
        return { content: [text(formatControls(list))] };
      }
      case "inspect": {
        const selector = optional(input, "selector");
        if (!selector) throw new Error("Pass selector.");
        const tab = await activeTab(context.windowId);
        const result = await inspector<InspectResult>(tab, "inspect", {
          selector,
          limit: number(input, "limit"),
        });
        return { content: [text(formatInspect(result))] };
      }
      case "observe":
        return { content: await observeTool(context.windowId, input) };
      case "list_apps":
        return {
          content: [text(JSON.stringify(await listApps(), null, 2))],
        };
      case "save_app":
        return { content: await save(context, input) };
      case "delete_app": {
        if (typeof input.id !== "string") throw new Error("Pass id.");
        const app = await deleteApp(input.id);
        return {
          content: [text("Deleted app " + JSON.stringify(app.name) + ".")],
        };
      }
      default:
        throw new Error("Unknown tool " + name);
    }
  } catch (error) {
    return {
      content: [text((error as Error).message || String(error))],
      isError: true,
    };
  }
}
