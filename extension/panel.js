import { sp, ic, claudeMark, gptMark, esc } from './brand.js';
import { CAPABILITIES } from './capabilities.js';
import { AGENTS, stream, isConnected, listConnectors, decide, listAccounts, signIn, signOut, builtinReady, accountOf } from './ai.js';
import { systemPrompt, connectorPrompt, extractTool, proseOf } from './prompt.js';
import { parseTool } from './parse.js';
import { toolIcon } from './tool-icons.js';
import { siteOf, findFavicon } from './favicons.js';
import { openFrame, closeFrame, hasFrame } from './frames.js';
import { mountConnect, getSettings, saveSettings, APP } from './connect.js';
import { currentPage, readPage, pickOnPage, cancelPick } from './page.js';
import { markdown } from './md.js';
import { toolBlock, writingBlock, withTheme } from './ui/block.js';
import { trail, reasoning, items, headline } from './trail.js';
import { firstAsk, siteNotes } from './sites.js';
import { logos, logo } from './logos.js';
import { Chat, message as newMessage, failure, turns, upgrade, textOf, thoughtOf, errorOf, callsOf } from './chat.js';

const $ = s => document.querySelector(s);
const ui = __ui.mount(document.body);
const toast = (text, options) => ui.toast(text, options);
const local = chrome.storage.local;
const send = async msg => {
  const r = await chrome.runtime.sendMessage(msg);
  if (!r?.ok) throw new Error(r?.error || 'No answer from the extension');
  return r.result;
};

const newChat = (toolId = null) => ({ id: crypto.randomUUID(), title: '', toolId, messages: [] });
const S = {
  settings: {}, view: 'create', reconnect: false, api: null, // which API provider is unfolded; null follows the one in use
 
  chat: newChat(), chats: [],
  draft: '', page: null, usePage: true, picked: null, picking: false,
  busy: null,                       // {chat, engine, doing, shown, began, stopped} while a reply is being written
  connectors: null,                 // what is set up in their Claude, once asked
  accounts: null, adding: false, signing: null, // the agents' sign-ins, from the bridge
  builtin: false,                   // Chrome's own model can run here
  fresh: '', first: false,           // what to animate in next; is this the suggested first prompt
  tools: {}, running: {}, userScripts: true, templates: [], viewing: null,
  still: false, seenTools: false    // the last click came from the keyboard, so nothing should move
};

// ---------- which chat this is ----------
const isClaude = () => ['claude-code', 'anthropic'].includes(S.settings.provider || 'claude-code');
const provider = () => S.settings.provider || 'claude-code';
const viaKey = () => ['anthropic', 'openai'].includes(provider());
const chatName = () => isClaude() ? 'Claude' : provider() === 'builtin' ? 'Chrome’s built-in model'
  : provider() === 'openai' && S.settings.baseUrl ? S.settings.apiModel : 'ChatGPT';
const MODELS = [['claude-opus-5-5', 'Opus 5.5'], ['claude-sonnet-5-5', 'Sonnet 5.5'], ['claude-haiku-5-5', 'Haiku 5.5']];
const model = () => viaKey() ? S.settings.apiModel || '' : provider() === 'builtin' ? '' : S.settings.model || (isClaude() ? 'claude-sonnet-5-5' : '');
// Older settings kept the API key's model in `model`. With nothing connected, Chrome's own model is used if it can run.
const tidy = s => {
  if (['anthropic', 'openai'].includes(s.provider) && !s.apiProvider) s = { ...s, apiProvider: s.provider, apiModel: s.model, model: undefined };
  return isConnected(s) || s.bridgeToken || !S.builtin ? s : { ...s, provider: 'builtin' };
};

// Every model the user can pick: one group per signed-in account, then the API key, then Chrome's own model.
function choices() {
  const s = S.settings, groups = [];
  for (const a of (S.accounts || []).filter(a => a.signedIn && a.models.length))
    groups.push({ provider: a.agent === 'claude' ? 'claude-code' : 'codex', account: a.id, name: a.agent === 'claude' ? 'Claude' : 'ChatGPT', who: a.email, models: a.models });
  if (s.bridgeToken && AGENTS[provider()] && !groups.some(g => g.account === accountOf(s))) // before the accounts are known
    groups.unshift({ provider: provider(), account: accountOf(s), name: isClaude() ? 'Claude' : 'ChatGPT', who: '',
      models: isClaude() ? MODELS.map(([id, name]) => ({ id, name })) : [{ id: '', name: 'Default model', main: true }] });
  if (s.apiKey && s.apiProvider) groups.push({ provider: s.apiProvider, name: s.apiProvider === 'anthropic' ? 'Anthropic API' : 'OpenAI API', who: 'Billed per use', models: [{ id: s.apiModel || '', name: s.apiModel || 'Default model', main: true }] });
  if (S.builtin) groups.push({ provider: 'builtin', name: 'Chrome', who: 'Runs on this computer', models: [{ id: '', name: 'Built-in model', main: true }] });
  return groups;
}
const inUse = g => g.provider === provider() && (!g.account || g.account === accountOf(S.settings));
const picks = m => m.id === model() || (!model() && m.main);
function modelLabel() {
  const m = choices().find(inUse)?.models.find(picks);
  return m?.name || model() || chatName();
}
function modelsMenu() {
  S.choices = [];
  const mark = p => p === 'builtin' ? ic('chip') : ['claude-code', 'anthropic'].includes(p) ? claudeMark(14) : gptMark(14);
  $('#models').innerHTML = choices().map(g => `<div data-ui="group"><h3>${mark(g.provider)}${esc(g.name)}${g.who ? `<small>${esc(g.who)}</small>` : ''}</h3>${g.models.map(m => {
    const on = inUse(g) && picks(m);
    S.choices.push({ provider: g.provider, account: g.account, model: m.id });
    return `<button type="button" data-choose="${S.choices.length - 1}" data-close aria-pressed="${on}"><span>${esc(m.name)}</span>${on ? ic('check') : ''}</button>`;
  }).join('')}</div>`).join('') + '<div data-ui="group"><button type="button" data-view="settings" data-close><span>Add an account</span></button></div>';
}
async function refreshAccounts() {
  if (!S.settings.bridgeToken) return;
  let list;
  try { list = await listAccounts(S.settings); } catch { return; }
  if (JSON.stringify(list) === JSON.stringify(S.accounts)) return;
  S.accounts = list;
  local.set({ accounts: list });
  if (S.view === 'settings') render(); else renderComposer();
  if ($('#models')?.matches(':popover-open')) modelsMenu();
}

// ---------- connectors ----------
// Claude Code only: it is the one that can ask before each call.
const canConnect = () => provider() === 'claude-code';
// The Claude account whose connectors are offered: the one in use, or else the first one signed in.
const connectorAccount = () => canConnect() ? accountOf(S.settings) : (S.accounts || []).find(a => a.agent === 'claude' && a.signedIn)?.id;
const picked = () => canConnect() ? S.settings.connectors || [] : [];
const shortName = n => n.replace(/^claude\.ai /, '').replace(/^plugin:[^:]+:/, '');
const words = t => t.replace(/[_-]+/g, ' ');
// One entry per key, in the order first seen. A later one takes its place only if it is preferred and the earlier one is not.
const unique = (list, key, preferred) => {
  const seen = new Map();
  for (const x of list) if (!seen.has(key(x)) || preferred(x) && !preferred(seen.get(key(x)))) seen.set(key(x), x);
  return [...seen.values()];
};

// The + menu.
function moreMenu(error) {
  const box = $('#more');
  if (!box) return;
  const list = S.connectors, can = S.page && S.userScripts, account = connectorAccount();
  const row = c => {
    const name = shortName(c.name), head = `${logo(name)}<span>${esc(name)}</span>`;
    return c.status === 'connected' ? `<label>${head}<input type="checkbox" data-ui="switch" value="${esc(c.name)}"${picked().includes(c.name) ? ' checked' : ''}></label>`
      : `<div>${head}<small>${c.status === 'needs-auth' ? 'Needs sign-in' : 'Not available'}</small></div>`;
  };
  const connectors = !account ? '' : `<div data-ui="group"><h3>Connectors</h3>${error ? `<p>${esc(error)}</p>` : !list ? '<p><span data-ui="shimmer">Asking your Claude</span></p>'
    : list.length ? `${unique(list, c => shortName(c.name).toLowerCase(), c => c.status === 'connected').map(row).join('')}<p>${canConnect() ? 'Claude asks you before it uses one.' : 'Turning one on switches this chat to Claude.'}</p>` : '<p>Your Claude has no connectors yet.</p>'}
    <button type="button" data-manage-connectors data-close><span>Manage connectors</span>${ic('external')}</button></div>`;
  box.innerHTML = `<div data-ui="group"><button type="button" data-pick data-close${can ? '' : ' disabled'}>${ic('page')}<span>${S.picking ? 'Stop picking' : 'Pick something on the page'}${can ? '' : '<small>Open a website first</small>'}</span></button></div>${connectors}`;
}
async function loadConnectors() {
  const account = connectorAccount();
  S.connectors = null;
  moreMenu();
  if (!account) return;
  try {
    S.connectors = await listConnectors(S.settings, account);
    for (const c of S.connectors) if (c.logo) logos[shortName(c.name)] = c.logo;
    local.set({ logos });
    moreMenu();
  }
  catch (e) { moreMenu(e.message); }
}

function approvalCard({ approval, toolName, input, toolMetadata: { connector, readOnly } }) {
  return `<div data-ui="approval" class="call"><p>${logo(shortName(connector))} <b>${esc(shortName(connector))}</b>: ${esc(words(toolName))}</p><pre tabindex="0">${esc(JSON.stringify(input, null, 2))}</pre>
    <div data-part="footer"><button data-ui="button" data-size="small" data-variant="primary" data-allow="once">Allow</button>${readOnly ? '<button data-ui="button" data-size="small" data-allow="chat">Allow for this chat</button>' : ''}<button data-ui="button" data-size="small" data-allow="no">Don’t allow</button></div></div>`;
}
const waiting = reply => reply ? callsOf(reply).filter(c => c.state === 'approval-requested') : [];
// Shows the next call that is waiting for an answer, if any.
function showApproval(reply) {
  const slot = $('#live .approval');
  if (!slot) return;
  const next = waiting(reply)[0];
  if (slot.dataset.id === (next?.approval.id || '')) return;
  slot.dataset.id = next?.approval.id || '';
  slot.innerHTML = next ? approvalCard(next) : '';
  if (next) $('.log').follow?.();
}
function answerCall(busy, call, approved) {
  busy.doing = `${approved ? 'Using' : 'Skipped'} ${shortName(call.toolMetadata.connector)}`;
  if (approved) busy.used.add(shortName(call.toolMetadata.connector));
  busy.engine.addToolApprovalResponse({ id: call.approval.id, approved });
  decide(S.settings, call.approval.id, approved).catch(e => toast(e.message, { tone: 'danger' }));
}

// ---------- small parts ----------
const surfaceText = t => {
  if (t.surface === 'panel') return 'Opens in this panel';
  if (t.surface === 'background') return 'Runs in the background';
  const { matches } = parseTool(t.html);
  if (matches.some(m => /^(<all_urls>|(\*|https?):\/\/\*\/)/.test(m))) return 'All websites';
  const hosts = [...new Set(matches.map(m => m.split('/')[2]?.replace(/^\*\./, '')))].filter(Boolean);
  return hosts.length > 2 ? `${hosts[0]} and ${hosts.length - 1} more` : hosts.join(', ');
};

// ---------- views ----------
function render() {
  const connected = isConnected(S.settings) && !S.reconnect;
  $('#top').hidden = !connected;
  $('#chats').hidden = S.view !== 'create';
  $('#home').hidden = S.view === 'create';
  $('#title').textContent = { tools: 'Tools', settings: 'Settings' }[S.view] || '';
  $('#newChat').hidden = S.view !== 'create' || !S.chat.messages.length;
  $('#newTool').hidden = !connected || S.view !== 'tools' || !Object.keys(S.tools).length;
  $('#warn').hidden = S.userScripts || !connected;
  const view = $('#view');
  if (!connected) {
    if (view.dataset.name === 'join') return;
    view.dataset.name = 'join';
    delete view.dataset.chat;
    const lost = S.reconnect && !!S.settings.bridgeToken; // from the built-in model there was nothing to lose
    view.innerHTML = `<div class="join"><h2>${lost ? 'Reconnect your agent' : 'Connect your agent'}</h2><p class="muted">${lost ? 'The bridge on this computer stopped.' : 'One prompt, then you can change any page.'}</p><div class="connect"></div>
      ${S.reconnect ? '<button data-ui="button" data-variant="ghost" data-cancel-reconnect>Back to the chat</button>' : ''}</div>`;
    mountConnect(view.querySelector('.connect'));
    return;
  }
  const was = view.dataset.name;
  view.dataset.name = S.view;
  if (S.view !== 'create') delete view.dataset.chat;
  if (S.view === 'create') renderChat();
  else if (S.view === 'tools') renderTools(view);
  else view.innerHTML = settingsView();
  if (was && was !== S.view) ease(view.firstElementChild, { opacity: 0, transform: `translateX(${Math.sign(VIEWS.indexOf(S.view) - VIEWS.indexOf(was)) * 10}px)` });
}
const VIEWS = ['join', 'create', 'tools', 'settings'];
const hello = () => {
  const h = new Date().getHours();
  return `${h < 5 || h >= 18 ? 'Good evening' : h < 12 ? 'Good morning' : 'Good afternoon'}${S.settings.name ? ', ' + esc(S.settings.name) : ''}`;
};

function composer(placeholder) {
  return `<form data-ui="ask" id="ask"><div id="picked"></div>
    <textarea id="msg" rows="1" placeholder="${placeholder}" aria-label="Message ${esc(chatName())}">${esc(S.draft)}</textarea>
    <div data-part="bar">
      <div data-ui="popover"><button type="button" data-ui="button" data-variant="ghost" data-size="small" class="more" aria-label="Add">${ic('plus')}<em></em></button><div data-part="content" id="more"></div></div>
      <span id="context"></span><span data-grow></span>
      <div data-ui="popover" data-align="end"><button type="button" data-ui="button" data-variant="ghost" data-size="small" class="model"><span></span>${ic('down')}</button><div data-part="content" id="models"></div></div>
      <button type="button" data-ui="button" data-icon="stop" data-stop aria-label="Stop" hidden></button>
      <button type="submit" data-part="send" id="send" aria-label="Send message">${ic('up')}</button>
    </div></form>`;
}
// The bits of the composer that change while you type or browse, so the text box keeps its focus.
function renderComposer() {
  if (!$('#ask')) return;
  $('#picked').innerHTML = S.picked ? `<span data-ui="chip" class="picked">${ic('page')}<span>${esc(S.picked.text)}</span><button type="button" data-unpick aria-label="Remove the picked element">${ic('x')}</button></span>` : '';
  const can = S.page && S.userScripts, n = picked().length, label = modelLabel();
  $('.more').setAttribute('aria-label', `Add${n ? `, ${n} connector${n > 1 ? 's' : ''} on` : ''}`);
  $('.more em').textContent = n || '';
  $('#context').innerHTML = can ? `<button type="button" data-ui="chip" data-use-page aria-pressed="${S.usePage}" title="${S.usePage ? `${esc(chatName())} will see the text and layout of this page` : 'This page is not shared'}">${ic('page')}<span>${esc(S.page.host)}</span></button>` : '';
  $('.model > span').textContent = label;
  $('.model').setAttribute('aria-label', `Model: ${label}`);
  if ($('#more')?.matches(':popover-open')) moreMenu();
  $('[data-stop]').hidden = !S.busy;
  $('#send').hidden = !!S.busy;
  $('#send').disabled = !S.draft.trim();
}

// A version that was replaced, or a tool that was deleted. The current one is a block.
function toolCard({ toolId, name }, latest) {
  return `<div data-ui="list"><button data-ui="item" data-code="${esc(toolId)}"${S.tools[toolId] ? '' : ' disabled'}>${ic('code')}<div><b>${esc(name)}</b><small>${latest ? 'Deleted' : 'Earlier version'}</small></div></button></div>`;
}

const isLatest = (m, i) => !!m.metadata?.toolId && !S.chat.messages.some((n, j) => j > i && n.metadata?.toolId === m.metadata.toolId);
function turn(m, i) {
  const meta = m.metadata || {}, error = errorOf(m), text = textOf(m);
  if (m.role === 'user') return `<div class="turn">${meta.picked ? `<p class="about">${ic('page')}${esc(meta.picked)}</p>` : ''}<div data-ui="message" data-from="user" class="me">${esc(text)}</div></div>`;
  if (error) return `<div data-ui="note" data-tone="danger" class="err" role="alert">${ic('alert')}<p>${esc(error.text)}</p>${error.offline ? '<button data-ui="button" data-size="small" data-reconnect>Reconnect</button>'
    : error.fix ? `<button data-ui="button" data-size="small" data-variant="primary" data-fix="${i}">Fix it</button>` : '<button data-ui="button" data-size="small" data-retry>Try again</button>'}</div>`;
  const latest = isLatest(m, i), card = meta.toolId && !(latest && S.tools[meta.toolId]);
  const thought = thoughtOf(m), did = meta.trail || meta.seconds && { seconds: meta.seconds, read: meta.read, used: meta.used, wrote: meta.wrote, open: meta.open };
  const activity = did ? trail({ ...did, thought }, meta.stopped) : meta.step ? `<p class="step muted">${esc(meta.step)}</p>` : '';
  return `<div class="turn">${activity}<div data-ui="response" class="say">${markdown(text)}</div><div class="slot">${card ? toolCard(meta, latest) : ''}</div><div class="tail"></div></div>`;
}
const ending = m => `<div class="acts"><button data-ui="button" data-variant="ghost" data-size="small" data-icon="copy" data-copy="${esc(textOf(m))}" aria-label="Copy"></button><button data-ui="button" data-variant="ghost" data-size="small" data-icon="refresh" data-retry aria-label="Try again"></button></div>`;

// Each message keeps its element for as long as it says the same thing. A tool's preview is a frame,
// and a frame that is taken out and put back loads again, which would make the chat jump.
let drawn = []; // {m, html, el, end, block}
const dropTurn = t => { t.block?.stop(); t.el.remove(); };
function clearTurns() { drawn.forEach(dropTurn); drawn = []; }
// The reply being written is drawn by renderLive until it is finished.
const writingNow = () => S.busy?.chat === S.chat && S.chat.messages.at(-1)?.role === 'assistant' ? S.chat.messages.at(-1) : null;
function drawTurns() {
  const live = writingNow(), messages = live ? S.chat.messages.slice(0, -1) : S.chat.messages;
  const same = drawn.findIndex((t, i) => t.m !== messages[i]);
  if (same >= 0) drawn.splice(same).forEach(dropTurn);
  messages.forEach((m, i) => {
    const t = drawn[i] ||= { m, html: '', el: null, end: '', block: null }, html = turn(m, i);
    if (t.html !== html) {
      const el = document.createRange().createContextualFragment(html).firstElementChild;
      t.block?.stop();
      t.el ? t.el.replaceWith(el) : $('#messages').append(el);
      Object.assign(t, { html, el, end: '', block: null });
    }
    if (m.role === 'user' || errorOf(m)) return;
    const end = i === messages.length - 1 && !S.busy ? ending(m) : '';
    if (t.end !== end) t.el.querySelector('.tail').innerHTML = t.end = end;
    const tool = isLatest(m, i) && S.tools[m.metadata.toolId];
    if (!tool) return;
    // Restyling is already on screen. Anything else that changed in the tool needs a new block, but not in the middle of a reply.
    if (t.block && !S.busy && withTheme(t.block.html(), {}) !== withTheme(tool.html, {})) { t.block.stop(); t.block = null; }
    if (!t.block) t.el.querySelector('.slot').append(t.block = blockFor(tool));
    t.block.setRunning(tool.surface !== 'panel' && !!S.running[tool.id]);
  });
}
function blockFor({ id, html, surface }) {
  const panel = surface === 'panel';
  return toolBlock({
    html, grow: S.fresh === 'reply', runLabel: panel ? 'Open' : 'Run',
    onRun: async () => await runTool(id) && !panel, // one that opens here has no Stop: Back does that
    onStop: () => send({ type: 'stop', id }).then(refresh),
    onTheme: (_, html) => send({ type: 'save', id, html }).catch(e => toast(e.message, { tone: 'danger' }))
  });
}
function showCode(html) { $('#code pre').textContent = html; $('#code').showModal(); }

// Keeps the composer and scroll area in place between messages, so nothing flashes and focus stays put.
function renderChat() {
  const view = $('#view'), filled = !!S.chat.messages.length;
  const key = [S.chat.id, chatName(), filled, S.first].join();
  if (view.dataset.chat !== key) {
    view.dataset.chat = key;
    view.innerHTML = filled
      ? `<div class="chat"><div data-ui="thread" class="log" tabindex="-1"><div id="messages"></div><div id="live" class="turn" aria-live="polite"></div></div>
        <div class="foot">${composer('Reply…')}<p class="muted">${sp.name} can make mistakes. Check important info.</p></div></div>`
      : `<div class="chat"><div class="empty"><h2>What should change on this page?</h2>
        ${composer('Describe a change')}${S.first ? '<p class="hint muted">Try this one on the page you have open. Press Enter to send it.</p>'
          : provider() === 'builtin' && !S.settings.bridgeToken ? '<div class="hint" data-ui="stack"><p class="muted">Using Chrome’s built-in model.</p><button data-ui="button" data-size="small" data-reconnect>Connect Claude or ChatGPT</button></div>' : ''}</div></div>`;
    clearTurns();
    if (matchMedia('(pointer: fine)').matches && !S.viewing && !$('dialog[open]')) $('#msg').focus({ preventScroll: true });
  }
  if (filled) {
    drawTurns();
    renderLive();
    if (S.fresh) queueMicrotask(() => $('.log')?.follow?.());
    S.fresh = '';
  }
  if ($('#msg').value !== S.draft) $('#msg').value = S.draft;
  if (S.first) $('#msg').setSelectionRange(S.draft.length, S.draft.length);
  renderComposer();
}

// The reply being written. It has the same shape as a finished one, so finishing moves nothing.
const still = matchMedia('(prefers-reduced-motion: reduce)');
function renderLive() {
  const live = $('#live');
  if (!live) return;
  const busy = S.busy?.chat === S.chat ? S.busy : null;
  live.hidden = !busy;
  if (!busy) { live.innerHTML = ''; return; }
  const reply = writingNow(), text = reply ? textOf(reply) : '', thought = reply ? thoughtOf(reply) : '', goal = proseOf(text);
  if (!live.firstChild) live.innerHTML = `${reasoning('', '', false, true)}<div data-ui="response" class="say"></div><div class="approval"></div><div class="slot"></div>`;
  const writing = /```html|<!--\s*toolsmith/i.test(text);
  const now = busy.doing || (writing ? 'Writing the code' : text ? 'Answering' : headline(thought) || 'Thinking');
  const seconds = Math.floor((Date.now() - busy.began) / 1000);
  const label = live.querySelector('.trail summary span'), full = seconds > 2 ? `${now} · ${seconds}s` : now;
  if (label.textContent !== full) label.textContent = full;
  live.querySelector('.trail').toggleAttribute('data-live', !text || writing);
  const list = live.querySelector('.trail ol'), steps = items({ read: busy.read, thought, used: [...busy.used] });
  if (list.html !== steps) {
    list.innerHTML = list.html = steps;
    const box = list.querySelector('[data-part=thought]');
    if (box) box.scrollTop = 1e9;
  }
  let part = goal.slice(0, Math.round(busy.shown));
  if ((part.match(/\*\*/g) || []).length % 2) part += '**'; // bold that hasn't been closed yet
  const prose = markdown(part), say = live.querySelector('.say');
  if (say.innerHTML !== prose) say.innerHTML = prose;
  const code = busy.shown >= goal.length && text.match(/(?:```html|<!--\s*toolsmith)[\s\S]*/i)?.[0];
  const slot = live.querySelector('.slot');
  if (code) {
    if (!slot.firstChild) slot.append(writingBlock());
    slot.firstChild.update(code);
  } else slot.replaceChildren();
  showApproval(reply);
}
// Text arrives in lumps. This lets it out evenly, faster when there is more waiting.
const replyText = busy => { const last = busy.chat.messages.at(-1); return last?.role === 'assistant' ? proseOf(textOf(last)) : ''; };
function reveal(busy) {
  if (busy.ticking) return;
  busy.ticking = true;
  const tick = () => {
    if (S.busy !== busy) return;
    const goal = replyText(busy).length;
    busy.shown = document.hidden || still.matches ? goal : Math.min(goal, busy.shown + Math.max(1, (goal - busy.shown) / 14));
    renderLive();
    busy.ticking = busy.shown < goal;
    if (busy.ticking) requestAnimationFrame(tick);
  };
  document.hidden ? tick() : requestAnimationFrame(tick);
}
async function revealed(busy) {
  for (let i = 0; i < 50 && S.busy === busy && !document.hidden && busy.shown < replyText(busy).length; i++) await new Promise(r => setTimeout(r, 30));
}

// The tools list is updated in place, row by row, so switches slide, rows travel and focus stays put.
// Yours come first, then the ready-made ones not added yet. Adding one keeps its row, which moves up.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const OUT = 'cubic-bezier(.19,1,.22,1)', MOVE = 'cubic-bezier(.32,.72,0,1)';
const ease = (el, from, options) => { if (!S.still) el.animate([calm.matches ? { opacity: from.opacity ?? 1 } : from, {}], { duration: 260, easing: OUT, fill: 'backwards', ...options }); };
// Best first: the icon of the site the tool is for, the agent's own drawing, a stock icon.
const favicons = {}, looked = new Set();
async function lookUp(site) {
  if (looked.has(site)) return;
  looked.add(site); // a site without a good one is asked again the next time the panel opens
  const found = await findFavicon(site);
  if (!found) return;
  favicons[site] = found;
  local.set({ favicons });
  if (S.view === 'tools') render();
}
function iconOf(t, size) {
  const { matches, icon, art } = parseTool(t.html), site = siteOf(matches);
  if (favicons[site]) return `<img class="fav" src="${esc(favicons[site])}" alt="">`;
  if (site) lookUp(site);
  return toolIcon(t.icon ?? icon, t.surface, size, art);
}

function toolsShell() {
  const tile = name => `<i>${toolIcon(name, 'page', 20)}</i>`;
  return `<div class="page" id="tools"><div data-ui="fold" id="blank"><div><div data-ui="empty"><div data-ui="fan" aria-hidden="true">${tile('color')}${tile('eye-off')}<i>${sp.mark(26)}</i></div>
      <h2>Make your first tool</h2><span>Ask for a change on any website. The tool it makes is kept here.</span><button data-ui="button" data-variant="primary" data-new>New tool</button></div></div></div>
    <ul data-ui="list" data-variant="flat" id="library"></ul></div>`;
}
function toolRow(key) {
  const li = document.createElement('li');
  li.dataset.key = key;
  li.dataset.ui = 'item';
  li.innerHTML = '<span data-part="tile"></span><button type="button" class="t" data-part="main"><b></b><small></small></button><span class="end"></span>';
  return li;
}
const menuItem = (attr, id, icon, label, tone = '') => `<button type="button" ${attr}="${esc(id)}"${tone ? ` data-tone="${tone}"` : ''}>${ic(icon)}${label}</button>`;
const menuFor = (t, on) => menuItem('data-edit', t.id, 'edit', 'Edit in chat') + (on && t.surface === 'panel' ? menuItem('data-end', t.id, 'stop', 'Stop') : '') + menuItem('data-code', t.id, 'code', 'View code') + (t.source === 'cli' ? '' : menuItem('data-delete', t.id, 'trash', 'Delete', 'danger'));
function fillRow(li, t, mine) {
  const $$ = s => li.querySelector(s), id = esc(t.id), on = mine && !!S.running[t.id], panel = t.surface === 'panel';
  const put = (el, html) => { if (el.html === html) return false; el.innerHTML = el.html = html; return true; };
  const kind = !mine ? 'ready' : panel ? 'panel' : 'switch', was = li.dataset.kind;
  li.dataset.kind = kind;
  li.toggleAttribute('data-on', on);
  li.toggleAttribute('data-added', mine);
  put($$('[data-part=tile]'), iconOf(t));
  put($$('b'), esc(t.name));
  const main = $$('.t');
  for (const k of ['template', 'run', 'menu']) delete main.dataset[k];
  main.dataset[!mine ? 'template' : panel ? 'run' : 'menu'] = mine ? t.id : t.file;
  if (mine) main.removeAttribute('aria-label'); else main.setAttribute('aria-label', `Add ${t.name}. ${t.description}`);
  put($$('small'), mine ? `${panel && on ? 'Running · ' : ''}${esc(surfaceText(t))}${t.source === 'cli' ? ' · from your tools folder' : ''}` : esc(t.description));
  li.changed = !!was && was !== kind;
  if (was !== kind) {
    $$('.end').innerHTML = !mine ? `<span data-part="reveal">${ic('plus')}</span>`
      : `${panel ? '' : `<input type="checkbox" data-ui="switch" data-run="${id}">`}<div data-ui="menu" data-align="end"><button type="button" data-ui="button" data-variant="ghost" data-size="small" data-icon="more"></button><div data-part="list"></div></div>`;
    if (was) { ease($$('.end'), { opacity: 0, transform: 'scale(.9)' }); ease($$('small'), { opacity: 0 }); }
  }
  const toggle = $$('.end input');
  if (toggle) { toggle.checked = on; toggle.setAttribute('aria-label', t.name); }
  $$('[data-icon=more]')?.setAttribute('aria-label', `More for ${t.name}`);
  if (mine) put($$('[data-part=list]'), menuFor(t, on));
}
function renderTools(view) {
  const fresh = !$('#tools');
  if (fresh) view.innerHTML = toolsShell();
  const list = $('#library'), focused = document.activeElement;
  const mine = Object.values(S.tools).sort((a, b) => b.updatedAt - a.updatedAt);
  // A ready-made one is not offered next to a tool of the same name.
  const plain = name => name.trim().toLowerCase(), have = new Set(mine.map(t => plain(t.name)));
  const ready = S.templates.map(t => ({ ...t, id: 'template:' + t.file })).filter(t => !S.tools[t.id] && !have.has(plain(t.name)));
  $('#blank').toggleAttribute('data-open', !mine.length);

  const rows = new Map([...list.children].filter(li => li.dataset.key).map(li => [li.dataset.key, li]));
  const before = new Map([...rows.values()].map(li => [li, li.getBoundingClientRect().top]));
  const wanted = [...mine, ...ready], keys = new Set(wanted.map(t => t.id));
  for (const [key, li] of rows) if (!keys.has(key)) leaveRow(li);
  wanted.forEach((t, i) => {
    const li = rows.get(t.id) || toolRow(t.id), at = [...list.children].filter(n => n.dataset.key)[i];
    if (at !== li) list.insertBefore(li, at || null);
    fillRow(li, t, i < mine.length);
  });
  if (focused !== document.activeElement && focused?.isConnected) focused.focus({ preventScroll: true, focusVisible: false });

  wanted.forEach((t, i) => {
    const li = list.querySelector(`[data-key="${CSS.escape(t.id)}"]`);
    if (!before.has(li)) {
      // The whole list trickles in once per panel; after that the view arrives as one piece.
      if (!fresh || !S.seenTools) ease(li, { opacity: 0, transform: 'translateY(8px)' }, { duration: 420, delay: fresh ? 60 + Math.min(i, 8) * 30 : 0 });
      return;
    }
    if (li.moving?.playState === 'running' && li.heading === li.offsetTop) return; // already on its way there
    li.moving?.cancel();
    li.heading = li.offsetTop;
    const by = before.get(li) - li.getBoundingClientRect().top;
    if (Math.abs(by) <= 1 || S.still || calm.matches) return li.classList.remove('lift');
    li.moving = li.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 380, easing: MOVE });
    if (li.changed) li.classList.add('lift'); // the row that was added or removed passes over the others
    li.moving.onfinish = () => li.classList.remove('lift');
  });
  if (fresh && wanted.length) S.seenTools = true;
}
// Fades where it stood while the rows below close the gap.
function leaveRow(li) {
  if (S.still) return li.remove();
  li.style.top = li.offsetTop + 'px';
  delete li.dataset.key;
  li.classList.add('gone');
  li.inert = true;
  li.animate([{}, calm.matches ? { opacity: 0 } : { opacity: 0, transform: 'scale(.98)' }], { duration: 140, easing: 'ease', fill: 'forwards' });
  setTimeout(() => li.remove(), 140);
}

// Settings is groups of rows: a label outside, one list, nothing boxed inside it.
const API = [['anthropic', 'Anthropic', 'Claude models', claudeMark(18)], ['openai', 'OpenAI', 'Or any compatible service', gptMark(18)], ['builtin', 'Chrome built-in', 'Runs on this computer, no key', ic('chip')]];
function settingsView() {
  const s = S.settings, current = s.provider || 'claude-code';
  const open = S.api ?? (AGENTS[current] ? '' : current);
  const row = (attrs, icon, name, sub, end = '') => `<button type="button" data-ui="item" ${attrs}><span data-part="tile">${icon}</span><div><b>${name}</b><small>${sub}</small></div>${end}</button>`;
  const tick = on => on ? ic('check') : '';
  const account = a => {
    const icon = a.agent === 'claude' ? claudeMark(18) : gptMark(18), app = APP[a.agent], on = !!AGENTS[current] && accountOf(s) === a.id;
    if (!a.installed) return row('disabled', icon, app, `Install ${app} to use your ${a.agent === 'claude' ? 'Claude' : 'ChatGPT'} plan`);
    if (!a.signedIn) return row(`data-sign-in="${a.agent}" data-account="${a.id}"`, icon, app, 'Not signed in · Sign in', ic('right'));
    return row(`data-use-account="${a.id}" aria-pressed="${on}"`, icon, esc(a.email || app), `${on ? 'In use · ' : ''}${esc(a.plan)} · ${app}`, tick(on));
  };
  const accounts = S.accounts?.filter(a => a.installed || !a.extra);
  const adding = S.signing ? `<div data-ui="item"><span data-part="tile">${ic('plug')}</span><div><b><span data-ui="shimmer">Finish signing in, in your browser</span></b><small>Pick the account you want to add</small></div><button data-ui="button" data-size="small" data-cancel-sign-in>Cancel</button></div>`
    : row(`data-add-account aria-expanded="${S.adding}"`, ic('plus'), 'Add another account', 'Switch between them in the model menu', ic('down'))
      + (S.adding ? row('data-sign-in="claude"', claudeMark(18), 'Claude account', 'Opens Claude’s sign-in page') + (S.accounts.some(a => a.agent === 'codex' && a.installed) ? row('data-sign-in="codex"', gptMark(18), 'ChatGPT account', 'Opens ChatGPT’s sign-in page') : '') : '');
  const extra = AGENTS[current] && S.accounts?.find(a => a.extra && a.id === accountOf(s));
  const agent = (id, name, plan, icon) => row(`data-provider="${id}" aria-pressed="${id === current}"`, icon, name, id === current ? `In use · your ${plan}` : `Your ${plan}`, tick(id === current));
  const field = (id, label, type, value, hint) => `<div data-ui="field"><label for="${id}">${label}</label><input id="${id}" type="${type}" value="${esc(value || '')}" autocomplete="off" spellcheck="false" placeholder="${hint}"></div>`;
  const mine = s.apiProvider === open;
  const fields = open && open !== 'builtin' ? `<div data-ui="card">${field('apiKey', 'API key', 'password', mine && s.apiKey, 'Paste your key')}
      ${field('model', 'Model', 'text', mine && s.apiModel, open === 'openai' ? 'Required' : 'Default')}${open === 'openai' ? field('baseUrl', 'Base URL', 'url', mine && s.baseUrl, 'https://api.openai.com/v1') : ''}</div>` : '';
  return `<div class="page">
    <h2>Accounts</h2><div data-ui="list">${!s.bridgeToken ? row('data-reconnect', ic('plug'), 'Connect Claude or ChatGPT', 'Use the plan you already pay for', ic('right'))
      : accounts ? accounts.map(account).join('') + adding : agent('claude-code', APP.claude, 'Claude plan', claudeMark(18)) + agent('codex', APP.codex, 'ChatGPT plan', gptMark(18))}</div>
    <p class="muted">Chats run on this computer, on the plan you already pay for.</p>
    <h2>API key</h2><div data-ui="list">${API.map(([id, name, sub, icon]) => row(`data-api="${id}" aria-expanded="${id === open}"`, icon, name, `${id === current ? 'In use · ' : ''}${sub}`, id === current ? tick(true) : ic('down'))).join('')}</div>
    ${open ? `<form id="api" data-ui="stack"><input type="hidden" id="provider" value="${open}">${fields}<button data-ui="button" data-variant="primary" data-wide type="submit">${open === 'builtin' ? 'Use this model' : 'Save'}</button></form>` : ''}
    <p class="muted">API keys are billed per use, and stored only in this browser.</p>
    ${s.bridgeToken ? `${extra ? `<button data-ui="button" data-variant="danger" data-wide data-remove-account="${extra.id}">Remove ${esc(extra.email || 'this account')}</button>` : ''}<button data-ui="button" data-variant="danger" data-wide data-disconnect>Disconnect agent</button>` : ''}</div>`;
}

// ---------- chatting ----------
async function keepChat() {
  if (!S.chat.messages.length) return;
  S.chats = [S.chat, ...S.chats.filter(c => c.id !== S.chat.id)].slice(0, 30);
  await local.set({ chats: S.chats, currentChat: S.chat.id });
}
function startChat(chat = newChat()) {
  stopReply();
  hideViewer();
  Object.assign(S, { chat, busy: null, picked: null, draft: '', view: 'create', reconnect: false, first: false });
  local.set({ currentChat: chat.messages.length ? chat.id : null });
  render();
}

function stopReply() {
  if (!S.busy) return;
  S.busy.stopped = true;
  S.busy.engine?.stop();
}

async function ask(text) {
  if (!text || S.busy) return;
  const chat = S.chat;
  chat.title ||= text.length > 42 ? text.slice(0, 42).replace(/\s+\S*$/, '') + '…' : text;
  chat.messages.push(newMessage('user', text, { picked: S.picked?.text, pickedDetail: S.picked }));
  S.draft = ''; S.picked = null; S.first = false; S.fresh = 'ask';
  await answer(chat);
}

async function answer(chat) {
  const busy = S.busy = { chat, engine: null, doing: '', read: '', shown: 0, began: Date.now(), seconds: 0, stopped: false, used: new Set(), answered: new Set() };
  const mine = () => S.busy === busy;
  const clock = setInterval(() => { if (mine()) renderLive(); }, 1000);
  const took = () => busy.seconds ||= Math.max(1, Math.round((Date.now() - busy.began) / 1000));
  const replyAt = chat.messages.length; // where the reply goes
  const reply = () => chat.messages[replyAt];
  // What it did, kept with the reply. Stays open if the reader opened it while it worked.
  const record = wrote => ({ seconds: took(), read: busy.read, used: [...busy.used], wrote, open: mine() && !!$('#live .trail')?.open });
  const thoughts = () => reply()?.parts.filter(p => p.type === 'reasoning' || p.type === 'dynamic-tool') || [];
  const settle = (text, metadata, kept = thoughts()) => { chat.messages[replyAt] = { id: reply()?.id || crypto.randomUUID(), role: 'assistant', parts: [...kept, { type: 'text', text }], metadata }; };
  render();
  keepChat();
  try {
    if (S.usePage && S.userScripts && S.page) { busy.doing = `Reading ${S.page.host}`; renderLive(); }
    let page = S.usePage && S.userScripts ? await currentPage() : null;
    if (page) {
      page = { ...page, outline: await readPage(page).catch(() => '') };
      if (page.outline) busy.read = `Read ${new URL(page.url).host}`;
    }
    busy.doing = '';
    if (mine()) renderLive();
    const connectors = picked(), settings = { ...S.settings, model: model() }, tool = S.tools[chat.toolId];
    const system = systemPrompt(__ui.icons) + siteNotes(page?.host) + (connectors.length ? connectorPrompt(connectors.map(shortName)) : '');
    let extra = []; // said to the model, never kept: asking it to repair its own reply
    const transport = {
      sendMessages: ({ messages, abortSignal }) => stream(settings, system, [...turns(messages, { tool, page: page?.outline ? page : null }), ...extra], { signal: abortSignal, connectors }),
      reconnectToStream: async () => null
    };
    const update = () => {
      const last = reply();
      if (!last || !mine()) return;
      for (const call of waiting(last)) {
        if (chat.allowed?.includes(`${call.toolMetadata.connector}/${call.toolName}`) && call.toolMetadata.readOnly && !busy.answered.has(call.approval.id)) {
          busy.answered.add(call.approval.id);
          queueMicrotask(() => answerCall(busy, call, true));
        }
      }
      if (textOf(last)) { took(); busy.doing = ''; reveal(busy); }
      renderLive();
    };
    const run = async () => {
      if (busy.stopped) throw Object.assign(new Error('Stopped'), { name: 'AbortError' });
      busy.engine = new Chat(chat, transport, update);
      await busy.engine.sendMessage();
      if (busy.stopped) throw Object.assign(new Error('Stopped'), { name: 'AbortError' });
      if (busy.engine.status === 'error') throw busy.engine.error;
      if (!reply()) throw new Error('No answer came back. Try again.');
      return textOf(reply());
    };
    let text = await run();
    let { html, note } = extractTool(text);
    let parsed;
    if (html) {
      try { parsed = parseTool(html); }
      catch (e) { // one automatic retry with the exact problem
        extra = [{ role: 'assistant', content: text }, { role: 'user', content: `That did not load: ${e.message} Send the whole corrected tool.` }];
        chat.messages.length = replyAt;
        busy.shown = 0; busy.doing = 'Fixing a mistake'; if (mine()) renderLive();
        text = await run();
        ({ html, note } = extractTool(text));
        if (!html) throw new Error('The tool could not be read. Try again.');
        parsed = parseTool(html);
      }
    }
    await revealed(busy);
    if (!mine()) return; // the user moved on
    if (!html) settle(text.trim(), record());
    else {
      const old = S.tools[chat.toolId] ? chat.toolId : twin(parsed);
      const edit = !!old;
      const { id } = await send({ type: 'save', id: old, html });
      chat.toolId = id;
      await loadStatus();
      settle(note || 'Here it is.', { ...record(edit ? 'Updated the tool' : 'Wrote the tool'), toolId: id, name: parsed.name });
    }
  } catch (e) {
    if (!mine()) return;
    if (e.name === 'AbortError' || busy.stopped) settle(replyText(busy) || 'Stopped.', { ...record(), stopped: true });
    else {
      chat.messages.length = replyAt;
      chat.messages.push(failure(e.message, { offline: e.offline }));
    }
  } finally {
    clearInterval(clock);
  }
  S.busy = null;
  S.fresh = 'reply';
  await keepChat();
  if (S.view === 'create') render();
}

// A tool already kept that does the same job: same name, same place, same sites. Asking again replaces it.
function twin({ name, surface, matches }) {
  const job = (n, s, m) => JSON.stringify([n.trim().toLowerCase(), s, [...m].sort()]), want = job(name, surface, matches);
  return Object.values(S.tools).find(t => t.source !== 'cli' && job(t.name, t.surface, parseTool(t.html).matches) === want)?.id;
}

function retry() {
  if (S.busy) return;
  const { messages } = S.chat;
  while (messages.length && messages.at(-1).role === 'assistant') messages.pop();
  if (messages.length) answer(S.chat);
}

// ---------- running tools ----------
function askApproval(name, capabilities) {
  $('#approveName').textContent = name;
  $('#approveList').innerHTML = capabilities.map(c => `<li>${esc(CAPABILITIES[c])}</li>`).join('');
  const dialog = $('#approve');
  dialog.showModal();
  // Not the close event: Chrome holds that back while the panel isn't being drawn.
  return new Promise(resolve => {
    dialog.onclick = e => { const b = e.target.closest('button[value]'); if (b) { dialog.close(); resolve(b.value === 'yes'); } };
    dialog.oncancel = () => resolve(false);
  });
}
// Answers whether it started.
async function runTool(id) {
  const { name } = S.tools[id];
  if (hasFrame(id)) return showViewer(id); // still running from before
  let started = false;
  try {
    let r = await send({ type: 'run', id });
    if (r.needsApproval) {
      if (!await askApproval(name, r.needsApproval)) return false;
      await send({ type: 'approve', id, capabilities: r.needsApproval });
      r = await send({ type: 'run', id });
    }
    if (r.surface === 'panel') {
      openFrame($('#stage'), id, r.token, r.tool).dataset.tool = id;
      showViewer(id);
    } else if (r.surface === 'page' && !r.tabs) toast('It’s on. Open or reload a matching page.');
    else if (r.surface === 'background') toast(`${name} is running`);
    started = true;
  } catch (e) { toast(e.message, { tone: 'danger' }); }
  await refresh();
  return started;
}
// A tool that lives in the panel keeps running when you go back, until you stop it or close the panel.
function showViewer(id) {
  S.viewing = id;
  $('#viewerName').textContent = S.tools[id].name;
  for (const frame of $('#stage').children) frame.hidden = frame.dataset.tool !== id;
  $('#viewer').hidden = false;
  $('#back').focus({ focusVisible: false });
}
function hideViewer() { S.viewing = null; $('#viewer').hidden = true; }
function endTool(id) {
  closeFrame(id);
  if (S.viewing === id) hideViewer();
}
async function loadStatus() {
  Object.assign(S, await send({ type: 'status' }));
  S.userScripts &&= await chrome.userScripts.getScripts().then(() => true, () => false);
}
async function refresh() {
  await loadStatus();
  render();
}

// ---------- the current page ----------
async function followPage() {
  const before = S.page;
  S.page = await currentPage().catch(() => null);
  if (S.picked && before?.tabId !== S.page?.tabId) S.picked = null;
  renderComposer();
  firstRun();
}
// The first time there is a page to work on, have something ready to send.
async function firstRun() {
  if (!S.page || !S.userScripts || !isConnected(S.settings) || (await local.get('onboarded')).onboarded) return;
  await local.set({ onboarded: true });
  if (S.chat.messages.length || S.draft || S.viewing) return;
  suggest(firstAsk(S.page.host));
}
function suggest(text) { startChat(); S.draft = text; S.first = true; render(); }
// Picked on the welcome page.
async function takePrompt() {
  const { firstPrompt } = await chrome.storage.session.get('firstPrompt');
  if (!firstPrompt) return;
  await chrome.storage.session.remove('firstPrompt');
  if (S.busy) return;
  await local.set({ onboarded: true });
  suggest(firstPrompt);
}
async function pickElement() {
  if (S.picking) return cancelPick(S.page);
  S.picking = true; renderComposer();
  try { S.picked = await pickOnPage(S.page) || S.picked; }
  catch { toast('Can’t pick on this page. Reload it and try again.'); }
  S.picking = false; renderComposer();
  $('#msg')?.focus();
}

// ---------- events ----------
const on = {
  view: b => { S.view = b.dataset.view; S.api = null; S.adding = false; render(); if (S.view === 'settings') refreshAccounts(); },
  new: () => startChat(),
  stop: () => stopReply(),
  pick: () => pickElement(),
  choose: b => {
    const c = S.choices[b.dataset.choose], next = { ...S.settings, provider: c.provider };
    if (c.account) Object.assign(next, { account: c.account, model: c.model || undefined });
    else if (c.provider !== 'builtin') next.apiModel = c.model || undefined;
    saveSettings(next);
  },
  useAccount: b => {
    const a = S.accounts.find(a => a.id === b.dataset.useAccount);
    saveSettings({ ...S.settings, provider: a.agent === 'claude' ? 'claude-code' : 'codex', account: a.id, model: a.models.some(m => m.id === S.settings.model) ? S.settings.model : undefined });
  },
  addAccount: () => { S.adding = !S.adding; render(); },
  signIn: async b => {
    const controller = new AbortController();
    S.signing = { controller }; S.adding = false; render();
    try {
      const id = await signIn(S.settings, b.dataset.signIn, b.dataset.account, controller.signal);
      S.signing = null;
      await refreshAccounts();
      const a = S.accounts?.find(a => a.id === id);
      if (a) { toast(`${a.email || APP[a.agent]} is signed in`); on.useAccount({ dataset: { useAccount: id } }); }
    } catch (e) { if (e.name !== 'AbortError') toast(e.message); }
    S.signing = null; render();
  },
  cancelSignIn: () => S.signing?.controller.abort(),
  removeAccount: async b => {
    try { await signOut(S.settings, b.dataset.removeAccount); } catch (e) { return toast(e.message); }
    S.accounts = S.accounts.filter(a => a.id !== b.dataset.removeAccount);
    const main = S.accounts.find(a => a.signedIn && !a.extra);
    await saveSettings({ ...S.settings, provider: main?.agent === 'codex' ? 'codex' : 'claude-code', account: main?.id || 'claude', model: undefined });
    toast('Account removed');
  },
  unpick: () => { S.picked = null; renderComposer(); $('#msg').focus(); },
  usePage: () => { S.usePage = !S.usePage; renderComposer(); $('[data-use-page]').focus(); },
  retry, reconnect: () => { S.reconnect = true; render(); },
  cancelReconnect: () => { S.reconnect = false; render(); },
  fix: b => ask(`Running it gave this error: ${errorOf(S.chat.messages[b.dataset.fix]).fix} Fix it.`),
  end: b => { send({ type: 'stop', id: b.dataset.end }).then(refresh); },
  run: b => S.running[b.dataset.run] && S.tools[b.dataset.run].surface !== 'panel' ? send({ type: 'stop', id: b.dataset.run }).then(refresh) : runTool(b.dataset.run),
  code: b => showCode(S.tools[b.dataset.code].html),
  menu: b => b.closest('li').querySelector('[data-icon=more]').click(), // the name opens it too
  edit: b => {
    const id = b.dataset.edit, { name } = S.tools[id];
    const chat = S.chats.find(c => c.toolId === id);
    startChat(chat || { ...newChat(id), title: name, messages: [newMessage('assistant', 'What should change?', { toolId: id, name })] });
  },
  delete: async b => {
    const { delete: id } = b.dataset;
    if (!await ui.confirm({ title: `Delete ${S.tools[id].name}?`, body: 'It stops running and is removed from your tools.', action: 'Delete', tone: 'danger' })) return;
    await send({ type: 'remove', id }); refresh();
  },
  template: async b => {
    const t = S.templates.find(t => t.file === b.dataset.template);
    const { id } = await send({ type: 'save', id: 'template:' + t.file, html: t.html, source: 'template' });
    await loadStatus();
    runTool(id);
  },
  allow: b => {
    const busy = S.busy, call = waiting(writingNow())[0];
    if (!call) return;
    if (b.dataset.allow === 'chat') (S.chat.allowed ||= []).push(`${call.toolMetadata.connector}/${call.toolName}`);
    answerCall(busy, call, b.dataset.allow !== 'no');
    renderLive();
  },
  manageConnectors: () => chrome.tabs.create({ url: 'https://claude.ai/settings/connectors' }),
  api: b => {
    const id = b.dataset.api;
    S.api = b.getAttribute('aria-expanded') === 'true' ? '' : id;
    render();
    $('#api')?.classList.add('in');
    $(`[data-api="${id}"]`).focus({ focusVisible: false });
    $('#api')?.scrollIntoView({ block: 'nearest' });
  },
  provider: b => saveSettings({ ...S.settings, provider: b.dataset.provider, account: AGENTS[b.dataset.provider], model: undefined }),
  disconnect: async () => {
    stopReply();
    await send({ type: 'unpair' }).catch(() => {});
    const { bridgePort, name } = S.settings;
    S.view = 'create';
    await saveSettings({ bridgePort, name });
  },
  chat: b => { startChat(S.chats.find(c => c.id === b.dataset.chat)); },
  clearChats: async () => { S.chats = []; await local.remove(['chats', 'currentChat']); startChat(); }
};
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (e.isTrusted) document.documentElement.toggleAttribute('data-still', S.still = !e.detail);
  for (const key in b.dataset) if (on[key]) { on[key](b); return; }
});
$('#view').addEventListener('input', e => {
  if (e.target.id !== 'msg') return;
  S.draft = e.target.value;
  $('#send').disabled = !S.draft.trim();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.picking) cancelPick(S.page); });
$('#view').addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id === 'ask') return ask(S.draft.trim());
  const value = id => $('#' + id)?.value.trim() || '';
  const kind = value('provider');
  const next = kind === 'builtin' ? { ...S.settings, provider: kind } : { ...S.settings, provider: kind, apiProvider: kind, apiKey: value('apiKey'), apiModel: value('model'), baseUrl: value('baseUrl') };
  if (kind !== 'builtin' && !next.apiKey) return toast('Add an API key first');
  if (kind === 'openai' && !next.apiModel) return toast('Add a model name first');
  await saveSettings(next);
  toast('Saved', { tone: 'ok' });
});
// Menus are filled as they open. `beforetoggle` doesn't bubble, so it is caught on the way down.
document.addEventListener('beforetoggle', e => {
  if (e.newState !== 'open') return;
  if (e.target.id === 'recents') {
    const past = $('#past');
    past.hidden = !S.chats.length;
    past.innerHTML = !S.chats.length ? '' : `<h3>Recent chats</h3>${unique(S.chats, c => c.title.toLowerCase(), c => c.id === S.chat.id).map(c => `<button type="button" data-chat="${esc(c.id)}" data-close${c.id === S.chat.id ? ' aria-current="true"' : ''}><span>${esc(c.title)}</span></button>`).join('')}<button type="button" data-clear-chats data-close><span>Clear all</span></button>`;
  }
  if (e.target.id === 'more') loadConnectors();
  if (e.target.id === 'models') { modelsMenu(); refreshAccounts(); }
}, true);
// A connector needs Claude, so turning one on in another chat switches it to Claude.
$('#view').addEventListener('change', e => {
  if (!e.target.closest('#more')) return;
  const here = canConnect(), others = here ? (S.settings.connectors || []).filter(n => n !== e.target.value) : [];
  const next = { ...S.settings, connectors: e.target.checked ? [...others, e.target.value] : others };
  if (!here) {
    const a = S.accounts.find(a => a.id === connectorAccount());
    Object.assign(next, { provider: 'claude-code', account: a.id, model: a.models.some(m => m.id === 'claude-sonnet-5-5') ? 'claude-sonnet-5-5' : a.models[0]?.id });
    toast('Switched to Claude to use connectors');
  }
  saveSettings(next);
});
// The switch in the tools list.
$('#view').addEventListener('change', e => {
  const id = e.target.dataset.run;
  if (!id) return;
  (e.target.checked ? runTool(id) : send({ type: 'stop', id }).then(refresh)).then(() => { e.target.checked = !!S.running[id]; });
});
$('#back').onclick = () => { hideViewer(); refresh(); };
$('#viewerEdit').onclick = () => on.edit({ dataset: { edit: S.viewing } });
$('#allow').onclick = () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });

for (const event of ['onActivated', 'onUpdated']) chrome.tabs[event].addListener(followPage);
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'session' && changes.firstPrompt?.newValue) return takePrompt();
  if (area !== 'local' || !changes.settings) return;
  const before = S.settings;
  S.settings = tidy(changes.settings.newValue || {});
  if (S.settings.pairedAt && S.settings.pairedAt !== before.pairedAt) { S.reconnect = false; S.accounts = null; toast(`${APP[AGENTS[S.settings.provider]]} connected`); refreshAccounts(); }
  if (JSON.stringify({ ...before, connectors: 0 }) === JSON.stringify({ ...S.settings, connectors: 0 })) return renderComposer();
  render();
  firstRun();
});
chrome.runtime.onMessage.addListener(m => {
  if (m.to !== 'panel') return;
  if (m.type === 'stopped') endTool(m.id);
  if (m.type === 'reloaded' && hasFrame(m.id)) { // its code changed: start the new version in the same place
    const was = S.viewing;
    closeFrame(m.id);
    loadStatus().then(() => runTool(m.id)).then(() => { if (was !== m.id) hideViewer(); });
  }
  if (m.type === 'changed' || m.type === 'stopped') refresh();
  // A tool from this chat failed while running: offer to fix it, once per problem.
  if (m.type === 'log' && m.entry.level === 'error') {
    const text = m.entry.message;
    if (m.entry.id !== S.chat.toolId || S.busy) { if (!S.busy) toast(`Tool error: ${text}`); return; }
    if (S.chat.messages.some(n => errorOf(n)?.fix === text)) return;
    S.chat.messages.push(failure(`The tool ran into a problem: ${text}`, { fix: text }));
    keepChat();
    if (S.view === 'create') render();
  }
});
// "Allow User Scripts" can be flipped while the panel is open.
setInterval(async () => {
  if (S.userScripts) return;
  await loadStatus();
  if (S.userScripts) { $('#warn').hidden = true; renderComposer(); firstRun(); }
}, 1000);

async function init() {
  const stored = await local.get(['chats', 'currentChat', 'accounts', 'builtin', 'logos', 'favicons']);
  Object.assign(logos, stored.logos);
  Object.assign(favicons, stored.favicons);
  S.builtin = !!stored.builtin; // asking Chrome can take a while, so last time's answer is used until it replies
  S.settings = tidy(await getSettings()); // not saved: connecting later should still feel like the first time
  S.accounts = stored.accounts || null;
  S.chats = (stored.chats || []).map(upgrade);
  S.chat = S.chats.find(c => c.id === stored.currentChat) || newChat();
  S.page = await currentPage().catch(() => null);
  await loadStatus();
  // Panel tools end when their panel closes, so clear any left marked as running.
  if ((await chrome.runtime.getContexts({})).filter(c => c.documentUrl?.includes('/panel.html')).length < 2) {
    for (const id in S.running) if (S.tools[id]?.surface === 'panel') { await send({ type: 'stop', id }).catch(() => {}); delete S.running[id]; }
  }
  render();
  refreshAccounts();
  Promise.race([builtinReady(), new Promise(r => setTimeout(r, 5000, false))]).then(async ready => {
    if (ready === S.builtin) return;
    S.builtin = ready;
    local.set({ builtin: ready });
    S.settings = tidy(await getSettings());
    render();
  });
  await takePrompt();
  firstRun();
  const files = await (await fetch('templates/index.json')).json();
  S.templates = await Promise.all(files.map(async file => { const html = await (await fetch('templates/' + file)).text(); return { file, html, ...parseTool(html) }; }));
  if (S.view === 'tools') render();
}
init();
