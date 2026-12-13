import { CAPABILITIES, EVENTS } from './capabilities.js';
import { parseTool } from './parse.js';
import { complete, isConnected } from './ai.js';

const local = chrome.storage.local, session = chrome.storage.session;
const get = async (key, fallback) => (await local.get(key))[key] ?? fallback;

// Serialise read-modify-write so concurrent messages don't clobber each other.
let queue = Promise.resolve();
const update = (area, key, fn, fallback = {}) => (queue = queue.catch(() => {}).then(async () => {
  const value = (await area.get(key))[key] ?? fallback;
  const next = fn(value) ?? value;
  await area.set({ [key]: next });
  return next;
}));

// Really call it: after the switch is turned off, the API object can still be there.
const userScriptsReady = async () => { try { await chrome.userScripts.getScripts(); return true; } catch { return false; } };

async function configure() {
  if (await userScriptsReady()) await chrome.userScripts.configureWorld({ messaging: true });
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
}
configure().catch(console.warn);

// ---------- offscreen ----------
let creating;
async function offscreen(message) {
  if (!(await chrome.offscreen.hasDocument())) {
    creating ||= chrome.offscreen.createDocument({
      url: 'offscreen.html', reasons: ['IFRAME_SCRIPTING'], justification: 'Runs background tools in a sandbox'
    }).finally(() => { creating = null; });
    await creating;
  }
  if (!message) return;
  for (let i = 0; i < 20; i++) {
    const r = await chrome.runtime.sendMessage({ to: 'offscreen', ...message }).catch(() => undefined);
    if (r !== undefined) return r;
    await new Promise(res => setTimeout(res, 50));
  }
  throw new Error('Offscreen page did not answer');
}

// ---------- logs ----------
async function log(id, level, message) {
  const entry = { id, level, message, time: Date.now() };
  await update(session, 'logs', l => [...l, entry].slice(-200), []);
  chrome.runtime.sendMessage({ to: 'panel', type: 'log', entry }).catch(() => {});
  bridge('/report', { entries: [entry] }).catch(() => {});
}

// ---------- tool lifecycle ----------
const getTool = async id => {
  const tool = (await get('tools', {}))[id];
  if (!tool) throw new Error('No such tool');
  return { ...tool, ...parseTool(tool.html) };
};
const missingCaps = async t => {
  const ok = (await get('approved', {}))[t.id] || [];
  return t.capabilities.filter(c => !ok.includes(c));
};
const tokenFor = async id => (await update(local, 'tokens', t => { t[id] ||= crypto.randomUUID(); }))[id];

let sources; // inlined: Chrome injects a shared file only once per page, even across worlds
async function pageScripts(t) {
  sources ||= Promise.all(['ui/ui.js', 'ui/ui.css', 'sdk.js'].map(async f => (await fetch(chrome.runtime.getURL(f))).text()));
  const [uiSource, uiStyles, sdkSource] = await sources;
  const hasUI = t.ui || /\b(toast|confirm|busy|copy)\b/.test(t.code); // a tool that shows nothing stays small
  const meta = { id: t.id, token: await tokenFor(t.id), name: t.name, ui: t.ui, markup: t.markup, theme: t.theme, css: hasUI ? uiStyles : '' };
  return [{ code: `${hasUI ? uiSource : ''}\n${sdkSource}\n__toolsmith.startPage(${JSON.stringify(meta)}, async function (tk, root, chrome) {\n${t.code}\n});` }];
}
const worldId = id => 'ts-' + id.replace(/[^a-zA-Z0-9]/g, '-');
const matchingTabs = matches => chrome.tabs.query({ url: matches });

async function start(t) {
  if (t.surface === 'page') {
    if (!await userScriptsReady()) throw new Error('Turn on "Allow User Scripts" for Splodge in chrome://extensions.');
    // Each tool gets its own world (so tools can't read each other's tokens), and messaging is per world.
    await chrome.userScripts.configureWorld({ worldId: worldId(t.id), messaging: true });
    const js = await pageScripts(t);
    await chrome.userScripts.unregister({ ids: [t.id] }).catch(() => {});
    await chrome.userScripts.register([{ id: t.id, matches: t.matches, js, runAt: t.runAt, world: 'USER_SCRIPT', worldId: worldId(t.id) }]);
    let count = 0;
    for (const tab of await matchingTabs(t.matches)) {
      const [r] = await chrome.userScripts.execute({ target: { tabId: tab.id }, js, world: 'USER_SCRIPT', worldId: worldId(t.id) }).catch(() => [{ skipped: true }]);
      if (r?.error) await log(t.id, 'error', r.error);
      else if (!r?.skipped) count++;
    }
    return { tabs: count };
  }
  if (t.surface === 'background') {
    await offscreen({ op: 'open', id: t.id, token: await tokenFor(t.id), tool: { markup: t.markup, code: t.code, theme: t.theme } });
  }
  return {};
}

async function cleanup(id) {
  if (await userScriptsReady()) {
    await chrome.userScripts.unregister({ ids: [id] }).catch(() => {});
    for (const tab of await chrome.tabs.query({})) {
      await chrome.userScripts.execute({ target: { tabId: tab.id }, js: [{ code: `document.dispatchEvent(new CustomEvent(${JSON.stringify('toolsmith-stop-' + id)}))` }] }).catch(() => {});
    }
  }
  if (await chrome.offscreen.hasDocument()) await offscreen({ op: 'close', id });
  for (const a of await chrome.alarms.getAll()) if (a.name.startsWith(id + '::')) await chrome.alarms.clear(a.name);
  for (const menuId of (await get('menus', {}))[id] || []) await chrome.contextMenus.remove(menuId).catch(() => {});
  const ruleIds = (await get('rules', {}))[id] || [];
  if (ruleIds.length) await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: ruleIds });
  await update(local, 'menus', m => { delete m[id]; });
  await update(local, 'rules', m => { delete m[id]; });
  await update(session, 'subs', s => { for (const path in s) delete s[path][id]; });
}

async function run(id) {
  const t = await getTool(id);
  const missing = await missingCaps(t);
  if (missing.length) return { needsApproval: missing };
  const { error } = await offscreen({ op: 'check', code: t.code });
  if (error) { await log(id, 'error', 'Syntax error: ' + error); throw new Error('Syntax error: ' + error); }
  await cleanup(id);
  await update(local, 'running', r => { r[id] = true; });
  try {
    const info = await start(t);
    return { ...info, surface: t.surface, token: await tokenFor(id), tool: { markup: t.markup, code: t.code, theme: t.theme } };
  } catch (e) {
    await update(local, 'running', r => { delete r[id]; });
    throw e;
  }
}

async function stop(id) {
  await update(local, 'running', r => { delete r[id]; });
  await cleanup(id);
  chrome.runtime.sendMessage({ to: 'panel', type: 'stopped', id }).catch(() => {});
}

async function save({ id, html, source }) {
  const parsed = parseTool(html);
  id ||= crypto.randomUUID();
  const before = (await get('tools', {}))[id];
  await update(local, 'tools', tools => {
    tools[id] = { id, html, source: source || before?.source || 'chat', name: parsed.name, description: parsed.description, surface: parsed.surface, capabilities: parsed.capabilities, updatedAt: Date.now() };
  });
  if (before && before.html !== html && (await get('running', {}))[id]) {
    const r = await run(id).catch(e => ({ error: e.message }));
    if (r.needsApproval || r.error) await stop(id);
    chrome.runtime.sendMessage({ to: 'panel', type: 'reloaded', id }).catch(() => {});
  }
  chrome.runtime.sendMessage({ to: 'panel', type: 'changed' }).catch(() => {});
  return { id };
}

async function remove(id) {
  await stop(id);
  for (const key of ['tools', 'approved', 'tokens']) await update(local, key, o => { delete o[id]; });
  await local.remove(Object.keys(await local.get(null)).filter(k => k.startsWith(`data:${id}:`)));
}

// ---------- tool RPC ----------
const BLOCKED = new Set(['downloads.open', 'tabs.sendMessage', 'tabs.connect']);

async function callChrome(t, path, args) {
  const parts = path.split('.');
  const method = parts.pop();
  const ns = parts.join('.');
  if (ns === 'storage.local' || ns === 'storage.sync') return storageShim(t.id, method, args[0]);
  const cap = parts[0];
  if (!t.approved.includes(cap) || !Object.hasOwn(CAPABILITIES, cap)) throw new Error(`Add "${cap}" to the tool's capabilities to use chrome.${path}`);
  if (BLOCKED.has(path) || !/^[a-zA-Z]+$/.test(method) || ['constructor', 'valueOf', 'toString'].includes(method)) throw new Error(`chrome.${path} is not allowed`);
  const target = parts.reduce((o, k) => o?.[k], chrome);
  if (typeof target?.[method] !== 'function') throw new Error(`chrome.${path} does not exist`);
  const prefix = t.id + '::';

  if (path === 'tabs.create' || path === 'tabs.update' || path === 'windows.create') {
    for (const url of [args.at(-1)?.url].flat().filter(Boolean)) {
      if (/^\s*(javascript|chrome-extension|data):/i.test(url)) throw new Error('That kind of URL is not allowed');
    }
  }
  if (path === 'alarms.create') {
    const [name, info] = typeof args[0] === 'string' ? args : ['', args[0]];
    return chrome.alarms.create(prefix + name, info);
  }
  if (path === 'alarms.clear' || path === 'alarms.get') {
    const a = await target[method](prefix + (args[0] || ''));
    return a?.name ? { ...a, name: a.name.slice(prefix.length) } : a;
  }
  if (path === 'alarms.getAll' || path === 'alarms.clearAll') {
    const mine = (await chrome.alarms.getAll()).filter(a => a.name.startsWith(prefix));
    if (method === 'clearAll') { for (const a of mine) await chrome.alarms.clear(a.name); return true; }
    return mine.map(a => ({ ...a, name: a.name.slice(prefix.length) }));
  }
  if (path === 'contextMenus.create') {
    const props = { ...args[0], id: prefix + (args[0].id || crypto.randomUUID()) };
    if (props.parentId) props.parentId = prefix + props.parentId;
    await chrome.contextMenus.remove(props.id).catch(() => {});
    await new Promise((res, rej) => chrome.contextMenus.create(props, () => chrome.runtime.lastError ? rej(new Error(chrome.runtime.lastError.message)) : res()));
    await update(local, 'menus', m => { m[t.id] = [...new Set([...(m[t.id] || []), props.id])]; });
    return props.id.slice(prefix.length);
  }
  if (path === 'contextMenus.update' || path === 'contextMenus.remove') return target[method](prefix + args[0], ...args.slice(1));
  if (path === 'contextMenus.removeAll') {
    for (const id of (await get('menus', {}))[t.id] || []) await chrome.contextMenus.remove(id).catch(() => {});
    return;
  }
  if (path === 'notifications.create') {
    const [name, options] = typeof args[0] === 'string' ? args : [crypto.randomUUID(), args[0]];
    const id = await chrome.notifications.create(prefix + name, { type: 'basic', title: t.name, message: '', ...options, iconUrl: chrome.runtime.getURL('assets/splodge-icon-128.png') });
    return id.slice(prefix.length);
  }
  if (path === 'declarativeNetRequest.updateDynamicRules') {
    await target[method](args[0]);
    await update(local, 'rules', m => { m[t.id] = [...new Set([...(m[t.id] || []), ...(args[0].addRules || []).map(r => r.id)])]; });
    return;
  }
  return target[method](...args);
}

async function storageShim(id, method, arg) {
  const prefix = `data:${id}:`;
  if (method === 'set') return local.set(Object.fromEntries(Object.entries(arg).map(([k, v]) => [prefix + k, v])));
  if (method === 'remove') return local.remove([arg].flat().map(k => prefix + k));
  if (method === 'get') {
    const all = await local.get(null);
    const mine = Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v]));
    if (arg == null) return mine;
    const defaults = typeof arg === 'object' && !Array.isArray(arg) ? arg : Object.fromEntries([arg].flat().map(k => [k, undefined]));
    return Object.fromEntries(Object.entries(defaults).map(([k, d]) => [k, mine[k] ?? d]));
  }
  if (method === 'clear') return local.remove(Object.keys(await local.get(null)).filter(k => k.startsWith(prefix)));
  throw new Error('Unsupported storage method');
}

async function rpc(token, method, params = {}) {
  const tokens = await get('tokens', {});
  const id = Object.keys(tokens).find(k => tokens[k] === token);
  if (!id || !(await get('running', {}))[id]) throw new Error('This tool is not running');
  const t = await getTool(id);
  t.approved = ((await get('approved', {}))[id] || []).filter(c => t.capabilities.includes(c));
  const need = cap => { if (!t.approved.includes(cap)) throw new Error(`This tool needs the "${cap}" capability`); };
  const key = `data:${id}:${params.key}`;

  switch (method) {
    case 'chrome': return callChrome(t, params.path, params.args || []);
    case 'subscribe': {
      const cap = params.path.split('.')[0];
      need(cap);
      await update(session, 'subs', s => { (s[params.path] ||= {})[id] = true; });
      return;
    }
    case 'store.get': return (await local.get(key))[key];
    case 'store.set': return local.set({ [key]: params.value });
    case 'store.remove': return local.remove(key);
    case 'log': return log(id, params.level, params.message);
    case 'stop': return stop(id);
    case 'fetch': {
      need('network');
      const url = new URL(params.url);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https URLs can be fetched');
      const { bridgePort = 7717 } = await get('settings', {});
      if (/^(127\.|0\.0\.0\.0$|\[::|(.+\.)?localhost\.?$)/.test(url.hostname) && ['7717', String(bridgePort)].includes(url.port)) throw new Error('Tools cannot call the CLI bridge');
      const r = await fetch(url, { credentials: 'omit', ...params.options });
      return { ok: r.ok, status: r.status, body: await r.text(), headers: Object.fromEntries(r.headers) };
    }
    case 'ai': {
      need('ai');
      const settings = await get('settings', {});
      const messages = [{ role: 'user', content: String(params.prompt) }];
      const system = params.system || 'Answer concisely.';
      if (settings.provider === 'builtin' || !isConnected(settings)) { // Chrome's own model, while nothing else is connected
        const r = await offscreen({ op: 'ai', settings, system, messages });
        if (r.error) throw new Error(r.error);
        return r.text;
      }
      return complete(settings, system, messages);
    }
    case 'page.run': {
      need('pages');
      const tabId = params.tabId ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id;
      const world = params.world === 'MAIN' ? { world: 'MAIN' } : { world: 'USER_SCRIPT', worldId: 'ts-pagerun' };
      const [r] = await chrome.userScripts.execute({ target: { tabId }, js: [{ code: params.code }], ...world });
      if (r.error) throw new Error(r.error);
      return r.result;
    }
    default: throw new Error('Unknown method ' + method);
  }
}

// ---------- events ----------
const ports = new Map(); // token -> Set<Port>
chrome.runtime.onUserScriptConnect?.addListener(port => {
  if (!ports.has(port.name)) ports.set(port.name, new Set());
  ports.get(port.name).add(port);
  port.onDisconnect.addListener(() => ports.get(port.name)?.delete(port));
});

async function deliver(id, path, args) {
  const token = (await get('tokens', {}))[id];
  for (const p of ports.get(token) || []) p.postMessage({ path, args });
  chrome.runtime.sendMessage({ to: 'frames', id, path, args }).catch(() => {});
}
async function broadcast(path, args) {
  const subs = (await session.get('subs')).subs?.[path] || {};
  for (const id in subs) await deliver(id, path, args);
}
// Listeners are registered at top level so events wake the service worker.
for (const path of EVENTS) {
  const [ns, name] = path.split('.');
  const event = chrome[ns]?.[name];
  if (path === 'webRequest.onCompleted') event?.addListener((...a) => { if (a[0].tabId >= 0) broadcast(path, a); }, { urls: ['<all_urls>'] });
  else event?.addListener((...a) => broadcast(path, a));
}
const owned = (path, full, args) => {
  const [id, ...rest] = String(full).split('::');
  return deliver(id, path, args(rest.join('::')));
};
chrome.alarms.onAlarm.addListener(a => owned('alarms.onAlarm', a.name, name => [{ ...a, name }]));
chrome.contextMenus.onClicked.addListener((info, tab) => owned('contextMenus.onClicked', info.menuItemId, menuItemId => [{ ...info, menuItemId }, tab]));
chrome.notifications.onClicked.addListener(full => owned('notifications.onClicked', full, name => [name]));
chrome.commands.onCommand.addListener((name, tab) => broadcast('commands.onCommand', [name, tab]));
chrome.omnibox.onInputEntered.addListener(text => broadcast('omnibox.onInputEntered', [text]));

// ---------- CLI bridge ----------
async function bridge(path, body) {
  const { bridgeToken, bridgePort = 7717 } = await get('settings', {});
  if (!bridgeToken) return null;
  const r = await fetch(`http://127.0.0.1:${bridgePort}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'x-toolsmith-token': bridgeToken },
    body: body && JSON.stringify(body)
  });
  if (!r.ok) throw new Error(r.status === 401 ? 'Wrong pairing code' : `Bridge error ${r.status}`);
  return r.json();
}

let syncing = false;
async function sync() {
  if (syncing) return;
  syncing = true;
  try {
    const data = await bridge('/tools');
    if (!data) return;
    const tools = await get('tools', {});
    const seen = new Set();
    for (const { file, html } of data.tools) {
      const id = 'cli:' + file;
      seen.add(id);
      if (tools[id]?.html === html) continue;
      await save({ id, html, source: 'cli' }).catch(e => log(id, 'error', e.message));
    }
    for (const id in tools) if (tools[id].source === 'cli' && !seen.has(id)) await remove(id);
  } finally { syncing = false; }
}

// ---------- restore ----------
async function restore() {
  await configure();
  for (const id in await get('running', {})) {
    const t = await getTool(id).catch(() => null);
    if (!t || t.surface === 'panel') await update(local, 'running', r => { delete r[id]; });
    else await start(t).catch(e => log(id, 'error', e.message));
  }
  if ((await get('settings', {})).bridgeToken) await offscreen();
}
chrome.runtime.onStartup.addListener(() => restore().catch(console.warn));
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.tabs.create({ url: 'welcome.html' });
  restore().catch(console.warn);
});

// ---------- messages ----------
const answer = (promise, reply) => promise.then(result => reply({ ok: true, result }), e => reply({ ok: false, error: e.message }));

// From page tools: only RPC, authenticated by the tool's private token.
chrome.runtime.onUserScriptMessage?.addListener((m, sender, reply) => {
  answer(rpc(m.token, m.method, m.params), reply);
  return true;
});

// From our own extension pages.
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m.to || sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  const ops = {
    rpc: () => rpc(m.token, m.method, m.params),
    'bridge-tick': sync,
    status: async () => ({ userScripts: await userScriptsReady(), running: await get('running', {}), tools: await get('tools', {}) }),
    save: () => save(m),
    run: () => run(m.id),
    stop: () => stop(m.id),
    remove: () => remove(m.id),
    approve: () => update(local, 'approved', a => { a[m.id] = [...new Set([...(a[m.id] || []), ...m.capabilities])]; }),
    pair: async () => { await offscreen(); await bridge('/tools'); await sync(); },
    unpair: () => bridge('/quit', {})
  };
  if (!ops[m.type]) return;
  answer(Promise.resolve(ops[m.type]()), reply);
  return true;
});
