import assert from "node:assert/strict";
import { test } from "node:test";
import { registerToolRuntime } from "../extension/background.js";
import { parseTool } from "../extension/parse.js";
import { hostName } from "../shared/protocol";
import {
  deleteApp,
  listApps,
  restoreApp,
  saveApp,
  syncScripts,
} from "../shared/apps";

type RecordMap = Record<string, any>;

function storage() {
  const data: RecordMap = {};
  return {
    data,
    getKeys: async () => Object.keys(data),
    async get(keys: string | string[] | null) {
      const entries = Object.entries(data).filter(
        ([key]) => !keys || [keys].flat().includes(key),
      );
      return structuredClone(Object.fromEntries(entries));
    },
    async set(change: RecordMap) {
      Object.assign(data, structuredClone(change));
    },
    async remove(keys: string | string[]) {
      for (const key of [keys].flat()) delete data[key];
    },
  };
}

function event() {
  type Listener = (...args: any[]) => unknown;
  const listeners = new Set<Listener>();
  return {
    hasListener: (fn: Listener) => listeners.has(fn),
    addListener: (fn: Listener) => listeners.add(fn),
    emit: (...args: any[]) => [...listeners].map((fn) => fn(...args)),
    listeners,
  };
}

// Real message handlers, in-memory Chrome APIs. No profiles or native hosts.
function setup() {
  const scripts = new Map<string, RecordMap>();
  const worlds = new Map<string, RecordMap>();
  const local = storage();
  const granted = new Set<string>();
  const messages: RecordMap[] = [];
  let documents = 0;
  const chrome = {
    storage: { local, session: storage() },
    permissions: {
      onAdded: event(),
      onRemoved: event(),
      getAll: async () => ({ permissions: [...granted] }),
      contains: async ({ permissions }: { permissions: string[] }) =>
        permissions.every((p) => granted.has(p)),
    },
    offscreen: {
      hasDocument: async () => documents > 0,
      createDocument: async () => {
        assert.equal(++documents, 1);
      },
    },
    runtime: {
      id: "id",
      getURL: (path: string) => "chrome-extension://id/" + path,
      getManifest: () => ({ optional_permissions: ["history"] }),
      onMessage: event(),
      getContexts: async () => [{ documentId: "panel" }],
      async sendMessage(message: RecordMap) {
        messages.push(message);
        if (message.op === "open" && message.tool.code.includes("fail-open"))
          return { error: "Sandbox unavailable" };
        if (message.op === "check")
          return {
            error: message.code.includes("const =") ? "Unexpected token" : null,
          };
        return true;
      },
    },
    userScripts: {
      async resetWorldConfiguration(id: string) {
        worlds.delete(id);
      },
      async configureWorld(config: RecordMap) {
        worlds.set(config.worldId ?? "", config);
      },
      async getScripts({ ids }: { ids?: string[] } = {}) {
        return [...scripts.values()].filter((s) => !ids || ids.includes(s.id));
      },
      async register(items: RecordMap[]) {
        for (const s of items) {
          assert(!scripts.has(s.id));
          scripts.set(s.id, s);
        }
      },
      async update(items: RecordMap[]) {
        for (const s of items) {
          assert(scripts.has(s.id));
          if (s.js[0].code.includes("reject-me"))
            throw new Error("Script rejected");
          scripts.set(s.id, s);
        }
      },
      async unregister({ ids }: { ids: string[] }) {
        for (const id of ids) scripts.delete(id);
      },
    },
    alarms: { onAlarm: event(), getAll: async () => [] },
    commands: { onCommand: event() },
    omnibox: { onInputEntered: event() },
    contextMenus: { onClicked: event() },
    notifications: { onClicked: event() },
    tabs: { query: async () => [] },
  };
  let lock = Promise.resolve<unknown>(undefined);
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (_: string, work: () => unknown) => {
        const result = lock.then(work);
        lock = result.catch(() => {});
        return result;
      },
    },
  });
  Object.assign(globalThis, {
    chrome,
    browser: chrome,
    fetch: async () => new Response(""),
  });
  const restore = registerToolRuntime();
  const sender = {
    id: "id",
    documentId: "panel",
    url: chrome.runtime.getURL("sidepanel.html"),
  };
  function send(type: string, fields: RecordMap = {}) {
    return new Promise<RecordMap>((resolve, reject) => {
      const result = chrome.runtime.onMessage.emit(
        { type, ...fields },
        sender,
        (r: RecordMap) =>
          r.ok ? resolve(r.result) : reject(new Error(r.error)),
      );
      assert.deepEqual(result, [true]);
    });
  }
  return { chrome, send, restore, granted, scripts, worlds, local, messages };
}

const html = (meta: RecordMap = {}, code = "") =>
  "<!-- toolsmith " +
  JSON.stringify({ name: "Example", ...meta }) +
  " --><script>" +
  code +
  "</script>";

test("App sync and tool cleanup own separate registrations and script worlds", async () => {
  const { send, restore, scripts, worlds } = setup();
  const app = await saveApp({
    matches: ["https://example.com/*"],
    css: "body {color:red}",
  });
  const id = app.id + "-css";
  const other = "cli:my.tool.html";
  for (const tool of [id, other, "cli:my-tool.html"]) {
    await send("save", { id: tool, html: html() });
    await send("run", { id: tool });
  }
  await Promise.all([syncScripts(), restore()]);
  assert(scripts.has(id));
  assert(scripts.has("tool:" + id));
  assert.equal(worlds.get("")?.messaging, false);
  const world = scripts.get("tool:" + other)?.worldId;
  assert.equal(worlds.get(world)?.messaging, true);
  assert.notEqual(world, scripts.get("tool:cli:my-tool.html")?.worldId);
  await send("remove", { id });
  assert(scripts.has(id));
  await deleteApp(app.id);
  assert(!scripts.has(id));
  assert(scripts.has("tool:" + other));
});

test("Failed app persistence rolls back registrations and concurrent edits survive startup sync", async () => {
  const { local, scripts } = setup();
  const app = await saveApp({ matches: ["<all_urls>"], js: "before()" });
  const before = structuredClone([...scripts.values()]);
  const set = local.set;
  local.set = async () => {
    throw new Error("Write failed");
  };
  await assert.rejects(saveApp({ id: app.id, js: "after()" }), /Write failed/);
  await assert.rejects(deleteApp(app.id), /Write failed/);
  assert.deepEqual([...scripts.values()], before);
  assert.deepEqual(await listApps(), [app]);
  local.set = set;
  await Promise.all([
    saveApp({ id: app.id, js: "after()" }),
    syncScripts(),
    saveApp({ id: app.id, css: "body {}" }),
  ]);
  assert.equal(scripts.size, 2);
  assert.match(scripts.get(app.id + "-js")?.js[0].code, /after\(\)/);
});

test("Malformed headers and unsafe IDs fail before saving", async () => {
  const { send, local } = setup();
  for (const meta of [
    { capabilities: "tabs" },
    { capabilities: ["unknown"] },
    { matches: [] },
    { matches: "*://example.com/*" },
    { name: {} },
  ]) {
    assert.throws(() => parseTool(html(meta)));
  }
  for (const id of ["__proto__", "constructor", "a::b"]) {
    await assert.rejects(send("save", { id, html: html() }), /Invalid tool ID/);
  }
  assert.deepEqual(local.data, {});
});

test("Approvals check the revision, declared capabilities and current Chrome grant", async () => {
  const { chrome, send, granted, local } = setup();
  const id = "t";
  const meta = { surface: "background", capabilities: ["history"] };
  await send("save", { id, html: html(meta) });
  const { updatedAt, needsApproval } = await send("run", { id });
  assert.deepEqual(needsApproval, ["history"]);
  await assert.rejects(
    send("approve", { id, capabilities: ["tabs"] }),
    /Tool changed/,
  );
  await assert.rejects(
    send("approve", { id, capabilities: needsApproval }),
    /not granted/,
  );
  granted.add("history");
  const onVisited = event();
  Object.assign(chrome, { history: { onVisited } });
  chrome.permissions.onAdded.emit();
  chrome.permissions.onAdded.emit();
  assert.equal(onVisited.listeners.size, 1);
  await send("save", { id, html: html(meta, "1") });
  await assert.rejects(
    send("approve", { id, updatedAt, capabilities: needsApproval }),
    /Tool changed/,
  );
  await send("approve", { id, capabilities: needsApproval });
  await assert.rejects(send("run", { id, updatedAt }), /Tool changed/);
  const { token } = await send("run", { id });
  assert(local.data.running[id]);
  granted.clear();
  chrome.permissions.onRemoved.emit({ permissions: ["history"] });
  assert(!(await send("status")).running[id]);
  await assert.rejects(
    send("rpc", { token, method: "store.get" }),
    /not running/,
  );
  granted.add("history");
  assert.deepEqual((await send("run", { id })).needsApproval, ["history"]);
});

test("Invalid live edits preserve the running version. Expanded scope waits for Run", async () => {
  const { send, scripts, local } = setup();
  const id = "live",
    meta = { matches: ["https://example.com/*"] };
  const original = html(meta, "1");
  await send("save", { id, html: original });
  const { token } = await send("run", { id });
  await assert.rejects(
    send("save", { id, html: html(meta, "const = 1") }),
    /Syntax error/,
  );
  await assert.rejects(
    send("save", { id, html: html(meta, "'reject-me'") }),
    /Script rejected/,
  );
  assert.equal(local.data.tools[id].html, original);
  assert.equal(local.data.tokens[id], token);
  assert(scripts.has("tool:" + id));
  await send("save", { id, html: html() });
  assert(!scripts.has("tool:" + id));
  assert(!local.data.running[id]);
  await send("run", { id });
  await send("save", { id, html: html({ capabilities: ["tabs"] }) });
  assert(!local.data.running[id]);
  assert.deepEqual((await send("run", { id })).needsApproval, ["tabs"]);
});

test("Tool data stays private and stale instances cannot act on a new run", async () => {
  const { send, local } = setup();
  const start = async (id: string) => {
    await send("save", { id, html: html({ surface: "panel" }) });
    return (await send("run", { id })).token;
  };
  const [a, b] = await Promise.all([start("cli"), start("cli:one")]);
  await send("rpc", {
    token: b,
    method: "store.set",
    params: { key: "counter", value: 7 },
  });
  const params = { path: "storage.local.get", args: [null] };
  assert.deepEqual(
    await send("rpc", { token: a, method: "chrome", params }),
    {},
  );
  await send("remove", { id: "cli" });
  assert.deepEqual(await send("rpc", { token: b, method: "chrome", params }), {
    counter: 7,
  });
  await send("run", { id: "cli:one" });
  await assert.rejects(
    send("rpc", { token: b, method: "stop" }),
    /not running/,
  );
  await Promise.all([
    send("run", { id: "cli:one" }),
    send("stop", { id: "cli:one" }),
  ]);
  assert(!local.data.running["cli:one"]);
});

test("A discarded panel document cannot leave a phantom tool running", async () => {
  const { chrome, send } = setup();
  await send("save", { id: "p", html: html({ surface: "panel" }) });
  await send("run", { id: "p" });
  assert((await send("status")).running.p);
  chrome.runtime.getContexts = async () => [{ documentId: "another-panel" }];
  assert(!(await send("status")).running.p);
});

test("Stale chat and theme edits neither overwrite newer versions nor recreate deleted tools", async () => {
  const { send } = setup();
  const first = await send("save", { html: html() });
  const next = await send("save", { ...first, html: html({ name: "New" }) });
  await assert.rejects(
    send("save", { ...first, html: html({ name: "Old" }) }),
    /changed or was removed/,
  );
  assert.equal((await send("status")).tools[first.id].name, "New");
  await send("remove", { id: first.id });
  await assert.rejects(
    send("save", { ...next, html: html() }),
    /changed or was removed/,
  );
  assert.deepEqual((await send("status")).tools, {});
});

test("An approved AI tool reaches the selected native provider without folder sync", async () => {
  const { chrome, send, local, messages } = setup();
  const onMessage = event();
  const hosts: string[] = [];
  Object.assign(chrome.runtime, {
    connectNative: (name: string) => {
      hosts.push(name);
      return {
        onMessage,
        onDisconnect: event(),
        disconnect() {},
        postMessage(request: RecordMap) {
          assert.equal(request.type, "complete");
          assert.equal(request.provider, "codex");
          assert.deepEqual(request.messages, [
            { role: "user", content: "hello" },
          ]);
          onMessage.emit({ type: "text", text: "answer" });
          onMessage.emit({ type: "result" });
        },
      };
    },
  });
  await local.set({ provider: "codex" });
  const id = "writer";
  await send("save", {
    id,
    html: html({ surface: "background", capabilities: ["ai"] }),
  });
  await send("approve", { id, capabilities: ["ai"] });
  const { token } = await send("run", { id });
  const answer = await send("rpc", {
    token,
    method: "ai",
    params: { prompt: "hello" },
  });
  assert.equal(answer, "answer");
  assert.deepEqual(hosts, [hostName]);
  assert(!messages.some((m) => m.op === "poll" || m.op === "ai"));
});

test("Restart does not resume a saved tool with missing permissions", async () => {
  const { send, restore, granted, local, messages } = setup();
  const id = "audit";
  granted.add("history");
  await send("save", {
    id,
    html: html({ surface: "background", capabilities: ["history"] }),
  });
  await send("approve", { id, capabilities: ["history"] });
  await send("run", { id });
  granted.clear();
  await restore();
  assert(!local.data.running[id]);
  assert.equal(messages.filter((m) => m.op === "open").length, 1);
  assert.deepEqual((await send("run", { id })).needsApproval, ["history"]);
});

test("A sandbox startup failure restores the previous background definition", async () => {
  const { send, local } = setup();
  const id = "scheduled";
  const meta = { surface: "background" };
  const working = html(meta, "1");
  await send("save", { id, html: working });
  await send("run", { id });
  await assert.rejects(
    send("save", { id, html: html(meta, "'fail-open'") }),
    /Sandbox unavailable/,
  );
  assert.equal(local.data.tools[id].html, working);
  assert(local.data.running[id]);
});

test("Apps keep only the last two definitions across edits, undo, pause and retry", async () => {
  const { scripts, local } = setup();
  const matches = ["https://example.org/*"];
  const features = ["a", "b", "c", "d"].map((id) => ({
    id,
    name: "Feature " + id,
  }));
  const build = (active: typeof features) => ({
    features: active,
    css: active.map((f) => "." + f.id + " {display:none}").join("\n"),
  });
  let app = await saveApp({ matches, ...build(features.slice(0, 1)) });
  for (let i = 2; i <= 4; i++) {
    app = await saveApp({ id: app.id, ...build(features.slice(0, i)) });
    assert.equal(app.version, i);
    assert.equal(app.previous?.version, i - 1);
    assert(!Object.hasOwn(app.previous!, "previous"));
  }
  const id = app.id;
  const undone = await restoreApp(app);
  assert.equal(undone.version, 3);
  assert.equal(undone.css, build(features.slice(0, 3)).css);
  assert.equal(undone.previous?.version, 4);
  await assert.rejects(restoreApp(app), /app changed/);
  const redone = await restoreApp(undone);
  assert.equal(redone.version, 4);
  const next = await saveApp({ id, ...build(features.slice(1)) });
  assert.equal(next.version, 5);
  assert.deepEqual(next.previous?.features, features);
  assert.deepEqual(next.features, features.slice(1));
  const paused = await saveApp({ id, enabled: false });
  assert.deepEqual(paused.previous, next.previous);
  const back = await restoreApp(paused);
  assert.equal(back.version, 4);
  assert.equal(back.enabled, false);
  assert.equal(scripts.size, 0);
  const enabled = await saveApp({ id, enabled: true });
  assert.equal(enabled.previous?.version, 5);
  assert(scripts.get(id + "-css")?.js[0].code.includes(".a {display:none}"));
  const before = structuredClone(local.data);
  const registrations = structuredClone([...scripts.values()]);
  await assert.rejects(
    saveApp(
      { id, js: "throw new Error()" },
      {
        verify: async () => {
          assert.deepEqual(local.data, before);
          throw new Error("Startup failed");
        },
      },
    ),
    /Startup failed/,
  );
  assert.deepEqual(local.data, before);
  assert.deepEqual([...scripts.values()], registrations);
  assert.equal((await saveApp({ id, ...build(features) })).version, 4);
  assert.equal((await saveApp({ id, name: "Changed" })).version, 6);
});

test("Legacy app definitions remain recoverable after the first edit", async () => {
  const { local } = setup();
  const { version, features, previous, ...legacy } = await saveApp({
    matches: ["https://example.org/*"],
    name: "Original",
    js: "example()",
  });
  local.data.apps = [legacy];
  const migrated = await saveApp({ id: legacy.id, js: "updated()" });
  assert.equal(migrated.previous?.version, 1);
  const restored = await restoreApp(migrated);
  assert.equal(restored.js, legacy.js);
  assert.deepEqual(restored.features, []);
  assert.equal(restored.createdAt, legacy.createdAt);
});
