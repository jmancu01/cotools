import { sp, I, claudeMark, gptMark, esc } from './kit.js';
import { CAPABILITIES } from './capabilities.js';
import { AGENTS, complete, isConnected, listConnectors, decide, listAccounts, signIn, signOut, builtinReady, accountOf } from './ai.js';
import { systemPrompt, connectorPrompt, extractTool, proseOf } from './prompt.js';
import { parseTool } from './parse.js';
import { toolIcon } from './tool-icons.js';
import { siteOf, findFavicon } from './favicons.js';
import { openFrame, closeFrame, hasFrame } from './frames.js';
import { mountConnect, getSettings, saveSettings, copyText, APP } from './connect.js';
import { currentPage, readPage, pickOnPage, cancelPick } from './page.js';
import { markdown } from './md.js';
import { toolBlock, writingBlock, withTheme } from './ui/block.js';
import { trail, trailShell, items, headline, WORDS } from './trail.js';
import { firstAsk, siteNotes } from './sites.js';
import { logos, logo } from './logos.js';

const $ = s => document.querySelector(s);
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
  busy: null,                       // {doing, thought, text, shown, began, controller} while a reply is being written
  connectors: null,                 // what is set up in their Claude, once asked
  accounts: null, adding: false, signing: null, // the agents' sign-ins, from the bridge
  builtin: false,                   // Chrome's own model can run here
  fresh: '', first: false,           // what to animate in next; is this the suggested first prompt
  stick: true,                      // the chat follows its end, until the user scrolls up
  tools: {}, running: {}, userScripts: true, templates: [], menu: null, viewing: null,
  still: false, seenTools: false    // the last click came from the keyboard, so nothing should move
};

// ---------- which chat this is ----------
const skin = () => ['claude-code', 'anthropic'].includes(S.settings.provider || 'claude-code') ? 'claude' : 'gpt';
const isClaude = () => skin() === 'claude';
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
function modelButton() {
  const g = choices().find(inUse), m = g?.models.find(picks);
  const label = m?.name || model() || chatName();
  return `<button type="button" class="model" popovertarget="models" aria-label="Model: ${esc(label)}"><span>${esc(label)}</span>${I.down}</button>`;
}
function modelsMenu() {
  S.choices = [];
  $('#models').innerHTML = choices().map(g => `<h2>${g.provider === 'builtin' ? I.chip : ['claude-code', 'anthropic'].includes(g.provider) ? claudeMark(14) : gptMark(14)}${esc(g.name)}${g.who ? `<small>${esc(g.who)}</small>` : ''}</h2><ul>${g.models.map(m => {
    const on = inUse(g) && picks(m);
    S.choices.push({ provider: g.provider, account: g.account, model: m.id });
    return `<li><button type="button" data-choose="${S.choices.length - 1}" aria-pressed="${on}"><span>${esc(m.name)}</span>${on ? I.check : ''}</button></li>`;
  }).join('')}</ul>`).join('') + '<button type="button" class="link" data-view="settings">Add an account</button>';
}
async function refreshAccounts() {
  if (!S.settings.bridgeToken) return;
  let list;
  try { list = await listAccounts(S.settings); } catch { return; }
  if (JSON.stringify(list) === JSON.stringify(S.accounts)) return;
  S.accounts = list;
  local.set({ accounts: list });
  if (S.view === 'settings') render(); else renderComposer();
  if ($('#models').matches(':popover-open')) modelsMenu();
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

// The + menu: the same in both looks.
function moreMenu(error) {
  const list = S.connectors, can = S.page && S.userScripts, account = connectorAccount();
  const row = c => {
    const ready = c.status === 'connected';
    return `<li>${ready ? `<label>${logo(shortName(c.name))}<span>${esc(shortName(c.name))}</span><input type="checkbox" role="switch" value="${esc(c.name)}"${picked().includes(c.name) ? ' checked' : ''}></label>`
      : `<div>${logo(shortName(c.name))}<span>${esc(shortName(c.name))}</span><small>${c.status === 'needs-auth' ? 'Needs sign-in' : 'Not available'}</small></div>`}</li>`;
  };
  const connectors = !account ? '' : `<h2>Connectors</h2>${error ? `<p>${esc(error)}</p>` : !list ? '<p class="shine">Asking your Claude</p>'
    : list.length ? `<ul>${unique(list, c => shortName(c.name).toLowerCase(), c => c.status === 'connected').map(row).join('')}</ul><p>${canConnect() ? 'Claude asks you before it uses one.' : 'Turning one on switches this chat to Claude.'}</p>` : '<p>Your Claude has no connectors yet.</p>'}
    <button type="button" class="link" data-manage-connectors>Manage connectors</button>`;
  $('#more').innerHTML = `<ul><li><button type="button" data-pick${can ? '' : ' disabled'}>${I.page}<span>${S.picking ? 'Stop picking' : 'Pick something on the page'}${can ? '' : '<small>Open a website first</small>'}</span></button></li></ul>${connectors}`;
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

function approvalCard({ connector, tool, input, readOnly }) {
  return `<div class="ask"><p>${logo(shortName(connector))}<b>${esc(shortName(connector))}</b>: ${esc(words(tool))}</p><pre tabindex="0">${esc(JSON.stringify(input, null, 2))}</pre>
    <div><button type="button" class="btn small press" data-allow="once">Allow</button>${readOnly ? '<button type="button" class="btn small quiet press" data-allow="chat">Allow for this chat</button>' : ''}<button type="button" class="btn small quiet press" data-allow="no">Don’t allow</button></div></div>`;
}
// Shows the next call that is waiting for an answer, if any.
function showApproval(busy) {
  const slot = $('#live .approval');
  if (!slot) return;
  const next = busy.asks[0];
  if (slot.dataset.id === (next?.id || '')) return;
  slot.dataset.id = next?.id || '';
  slot.innerHTML = next ? approvalCard(next) : '';
  if (next) $('.log').scrollTop = 1e9;
}
function answerCall(busy, call, allow) {
  busy.doing = `${allow ? 'Using' : 'Skipped'} ${shortName(call.connector)}`;
  if (allow) busy.used.add(shortName(call.connector));
  decide(S.settings, call.id, allow).catch(e => toast(e.message));
}

// ---------- small parts ----------
function toast(text) {
  $('#toasts').innerHTML = sp.toast(esc(text));
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    $('#toasts .toast').classList.add('gone');
    toast.timer = setTimeout(() => { $('#toasts').innerHTML = ''; }, 200);
  }, 4000);
}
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
  document.body.dataset.skin = connected && S.view === 'create' ? skin() : '';
  $('#top').hidden = !connected;
  for (const b of document.querySelectorAll('#top [data-view]')) b.dataset.view === S.view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  lightPill();
  $('#chats').hidden = S.view !== 'create' || !S.chats.length;
  $('#newChat').hidden = S.view !== 'create' || !S.chat.messages.length;
  $('#newTool').hidden = !connected || S.view !== 'tools' || !Object.keys(S.tools).length;
  $('#warn').hidden = S.userScripts || !connected;
  const view = $('#view');
  if (!connected) {
    if (view.dataset.name === 'join') return;
    view.dataset.name = 'join';
    delete view.dataset.chat;
    view.innerHTML = `<div class="join"><h1 class="two">${S.reconnect ? '<b>Reconnect your agent.</b> The bridge on this computer stopped.' : '<b>Connect your agent.</b> One prompt, then you can change any page.'}</h1><div class="connect"></div>
      ${S.reconnect ? '<button type="button" class="link" data-cancel-reconnect>Back to the chat</button>' : ''}</div>`;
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
// The black pill is a second, lit copy of the tabs, cut to the current one, so the text turns white exactly where the pill is.
function lightPill() {
  const nav = $('#top .pills'), b = nav.querySelector('[aria-current]'), lit = nav.querySelector('.lit');
  lit.classList.toggle('off', !b);
  if (b?.offsetWidth) lit.style.clipPath = `inset(0 ${nav.clientWidth - b.offsetLeft - b.offsetWidth}px 0 ${b.offsetLeft}px round 99px)`;
}

const hello = () => {
  const h = new Date().getHours();
  return `${h < 5 || h >= 18 ? 'Good evening' : h < 12 ? 'Good morning' : 'Good afternoon'}${S.settings.name ? ', ' + esc(S.settings.name) : ''}`;
};

function composer(placeholder) {
  return `<form class="box" id="ask"><div id="picked"></div><label class="sr" for="msg">Message ${esc(chatName())}</label>
    <textarea id="msg" rows="1" placeholder="${placeholder}">${esc(S.draft)}</textarea>
    <div class="tools"><span id="context"></span><span class="grow"></span><span id="pickModel"></span><span id="go"></span></div></form>`;
}
// The bits of the composer that change while you type or browse, so the text box keeps its focus.
function renderComposer() {
  if (!$('#ask')) return;
  $('#picked').innerHTML = S.picked ? `<span class="picked">${I.page}<span>${esc(S.picked.text)}</span><button type="button" data-unpick aria-label="Remove the picked element">${I.x}</button></span>` : '';
  const can = S.page && S.userScripts;
  const n = picked().length;
  $('#context').innerHTML = `<button type="button" class="ib more" popovertarget="more" aria-label="Add${n ? `, ${n} connector${n > 1 ? 's' : ''} on` : ''}" aria-pressed="${S.picking}">${I.plus}${n ? `<em>${n}</em>` : ''}</button>
    ${can ? `<button type="button" class="ctx" data-use-page aria-pressed="${S.usePage}" title="${S.usePage ? `${esc(chatName())} will see the text and layout of this page` : 'This page is not shared'}">${I.page}<span>${esc(S.page.host)}</span></button>` : ''}`;
  $('#pickModel').innerHTML = modelButton();
  if ($('#more').matches(':popover-open')) moreMenu();
  const full = !!S.draft.trim();
  $('#go').innerHTML = S.busy ? `<button type="button" class="go press" data-stop aria-label="Stop">${I.stop}</button>`
    : `<button class="go press" id="send" aria-label="Send message"${full ? '' : ' disabled'}>${I.up}</button>`;
}

// A version that was replaced, or a tool that was deleted. The current one is a block.
function toolCard(m, latest) {
  const t = S.tools[m.toolId], there = !!t, sheet = `<span class="sheet" aria-hidden="true">${t ? iconOf(t) : I.tool}</span>`;
  const text = `<button type="button" class="t" data-code="${esc(m.toolId)}"${there ? '' : ' disabled'}><b>${esc(m.name)}</b><small>${latest ? 'Deleted' : 'Earlier version'}</small></button>`;
  return `<div class="tool">${isClaude() ? text + sheet : sheet + text}</div>`;
}

const isLatest = (m, i) => !!m.toolId && !S.chat.messages.some((n, j) => j > i && n.toolId === m.toolId);
function message(m, i) {
  if (m.role === 'user') return `<div class="turn">${m.picked ? `<p class="about">${I.page}${esc(m.picked)}</p>` : ''}<p class="me">${esc(m.text)}</p></div>`;
  if (m.error) return `<div class="err" role="alert"><p>${esc(m.text)}</p>${m.offline ? '<button type="button" class="btn small press" data-reconnect>Reconnect</button>'
    : m.fix ? `<button type="button" class="btn small press" data-fix="${i}">Fix it</button>` : '<button type="button" class="btn small quiet press" data-retry>Try again</button>'}</div>`;
  const latest = isLatest(m, i), card = m.toolId && !(latest && S.tools[m.toolId]);
  return `<div class="turn">${m.trail ? trail(m.trail, m.stopped) : m.step ? `<p class="step">${esc(m.step)}</p>` : ''}<div class="say">${markdown(m.text)}</div><div class="slot">${card ? toolCard(m, latest) : ''}</div><div class="tail"></div></div>`;
}
const ending = i => `<div class="acts"><button type="button" class="ib" data-copy-text="${i}" aria-label="Copy"><span class="swap"><span>${I.copy}</span><span>${I.check}</span></span></button><button type="button" class="ib" data-retry aria-label="Try again">${I.retry}</button></div>${isClaude() ? `<div class="sig">${claudeMark(26)}</div>` : ''}`;

// Each message keeps its element for as long as it says the same thing. A tool's preview is a frame,
// and a frame that is taken out and put back loads again, which would make the chat jump.
let turns = []; // {m, html, el, end, block}
const dropTurn = t => { t.block?.stop(); t.el.remove(); };
function clearTurns() { turns.forEach(dropTurn); turns = []; }
function drawTurns() {
  const { messages } = S.chat;
  const same = turns.findIndex((t, i) => t.m !== messages[i]);
  if (same >= 0) turns.splice(same).forEach(dropTurn);
  messages.forEach((m, i) => {
    const t = turns[i] ||= { m, html: '', el: null, end: '', block: null }, html = message(m, i);
    if (t.html !== html) {
      const el = document.createRange().createContextualFragment(html).firstElementChild;
      t.block?.stop();
      t.el ? t.el.replaceWith(el) : $('#messages').append(el);
      Object.assign(t, { html, el, end: '', block: null });
    }
    if (m.role === 'user' || m.error) return;
    const end = i === messages.length - 1 && !S.busy ? ending(i) : '';
    if (t.end !== end) t.el.querySelector('.tail').innerHTML = t.end = end;
    const tool = isLatest(m, i) && S.tools[m.toolId];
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
    html, skin: skin(), grow: S.fresh === 'reply', runLabel: panel ? 'Open' : 'Run',
    onRun: async () => await runTool(id) && !panel, // one that opens here has no Stop: Back does that
    onStop: () => send({ type: 'stop', id }).then(refresh),
    onTheme: (_, html) => send({ type: 'save', id, html }).catch(e => toast(e.message))
  });
}
function showCode(html) { $('#code pre').textContent = html; $('#code').showModal(); }

// Keeps the composer and scroll area in place between messages, so nothing flashes and focus stays put.
function renderChat() {
  const view = $('#view'), filled = !!S.chat.messages.length;
  const key = [S.chat.id, skin(), filled, S.first].join();
  if (view.dataset.chat !== key) {
    view.dataset.chat = key;
    view.innerHTML = filled
      ? `<div class="chat ${skin()}"><div class="log" tabindex="-1"><div id="messages"></div><div id="live" class="turn" aria-live="polite"></div></div>
        <div class="foot">${composer(isClaude() ? 'Reply…' : 'Ask anything')}<p class="fine">${isClaude() ? 'Claude is AI and can make mistakes. Please double-check responses.' : `${esc(chatName())} can make mistakes. Check important info.`}</p></div></div>`
      : `<div class="chat ${skin()}"><div class="empty"><h1 class="greet">${isClaude() ? claudeMark(28) + `<span>${hello()}</span>` : 'What are you working on?'}</h1>
        ${composer(isClaude() ? 'How can I help you today?' : 'Ask anything')}${S.first ? '<p class="hint">Try this one on the page you have open. Press Enter to send it.</p>'
          : provider() === 'builtin' && !S.settings.bridgeToken ? '<p class="hint">Using Chrome’s built-in model. <button type="button" class="link" data-reconnect>Connect Claude or ChatGPT</button> for better tools.</p>' : ''}</div></div>`;
    clearTurns();
    if (filled) {
      const log = $('.log'), follow = new ResizeObserver(() => { if (S.stick) log.scrollTop = 1e9; });
      log.addEventListener('scroll', () => { S.stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60; }, { passive: true });
      follow.observe($('#messages')); follow.observe($('#live'));
      S.stick = true;
    }
    if (matchMedia('(pointer: fine)').matches && !S.viewing && !$('dialog[open]')) $('#msg').focus({ preventScroll: true });
  }
  if (filled) {
    if (S.fresh) S.stick = true;
    drawTurns();
    $('#messages').dataset.fresh = S.fresh;
    S.fresh = '';
    renderLive();
    if (S.stick) $('.log').scrollTop = 1e9;
  }
  if ($('#msg').value !== S.draft) $('#msg').value = S.draft;
  if (S.first) $('#msg').setSelectionRange(S.draft.length, S.draft.length);
  renderComposer();
  grow();
}

// The reply being written. It has the same shape as a finished one, so finishing moves nothing.
const still = matchMedia('(prefers-reduced-motion: reduce)');
function renderLive() {
  const live = $('#live');
  if (!live) return;
  live.hidden = !S.busy;
  if (!S.busy) { live.innerHTML = ''; return; }
  const { doing, text, shown, thought, began, read, used } = S.busy, goal = proseOf(text);
  if (!live.firstChild) live.innerHTML = `${trailShell('', '', false)}<div class="say"></div><div class="approval"></div><div class="slot"></div>${isClaude() ? `<div class="sig work" aria-hidden="true">${claudeMark(26)}<span class="shine"></span><small></small></div>` : ''}`;
  const writing = /```html|<!--\s*toolsmith/i.test(text);
  const now = doing || (writing ? 'Writing the code' : text ? 'Answering' : headline(thought) || 'Thinking');
  const label = live.querySelector('.step span');
  if (label.textContent !== now) label.textContent = now;
  label.classList.toggle('shine', !text || writing);
  const list = live.querySelector('.trail ol'), steps = items({ read, thought, used: [...used] });
  if (list.html !== steps) {
    list.innerHTML = list.html = steps;
    const box = list.querySelector('.thought');
    if (box) box.scrollTop = 1e9;
  }
  if (isClaude()) {
    const seconds = Math.floor((Date.now() - began) / 1000);
    const word = `${WORDS[(Math.floor(began / 1000) + Math.floor(seconds / 3)) % WORDS.length]}…`, el = live.querySelector('.work span');
    if (el.textContent !== word) el.textContent = word;
    live.querySelector('.work small').textContent = seconds ? `${seconds}s` : '';
  }
  let part = goal.slice(0, Math.round(shown));
  if ((part.match(/\*\*/g) || []).length % 2) part += '**'; // bold that hasn't been closed yet
  const prose = markdown(part), say = live.querySelector('.say');
  if (say.innerHTML !== prose) say.innerHTML = prose;
  const code = shown >= goal.length && text.match(/(?:```html|<!--\s*toolsmith)[\s\S]*/i)?.[0];
  const slot = live.querySelector('.slot');
  if (code) {
    if (!slot.firstChild) slot.append(writingBlock(skin()));
    slot.firstChild.update(code);
  } else slot.replaceChildren();
  showApproval(S.busy);
  if (S.stick) $('.log').scrollTop = 1e9;
}
// Text arrives in lumps. This lets it out evenly, faster when there is more waiting.
function reveal(busy) {
  if (busy.ticking) return;
  busy.ticking = true;
  const tick = () => {
    if (S.busy !== busy) return;
    const goal = proseOf(busy.text).length;
    busy.shown = document.hidden || still.matches ? goal : Math.min(goal, busy.shown + Math.max(1, (goal - busy.shown) / 14));
    renderLive();
    busy.ticking = busy.shown < goal;
    if (busy.ticking) requestAnimationFrame(tick);
  };
  document.hidden ? tick() : requestAnimationFrame(tick);
}
async function revealed(busy) {
  for (let i = 0; i < 50 && S.busy === busy && !document.hidden && busy.shown < proseOf(busy.text).length; i++) await new Promise(r => setTimeout(r, 30));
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
  return `<div class="plain" id="tools"><div class="fold" id="blank"><div><div class="blank"><div class="fan" aria-hidden="true">${tile('color')}${tile('eye-off')}<i>${sp.mark(26)}</i></div>
      <h2>Make your first tool</h2><p>Ask for a change on any website. The tool it makes is kept here.</p>${sp.button('New tool', { attrs: 'data-new' })}</div></div></div>
    <ul id="library"></ul></div>`;
}
function toolRow(key) {
  const li = document.createElement('li');
  li.dataset.key = key;
  li.innerHTML = '<div class="row"><span class="ico"></span><button type="button" class="t"><b></b><small></small></button><span class="end"></span></div>';
  return li;
}
function fillRow(li, t, mine) {
  const $$ = s => li.querySelector(s), id = esc(t.id), on = mine && !!S.running[t.id], panel = t.surface === 'panel';
  const put = (el, html) => { if (el.html === html) return false; el.innerHTML = el.html = html; return true; };
  const kind = !mine ? 'ready' : panel ? 'panel' : 'switch', was = li.dataset.kind;
  li.dataset.kind = kind;
  li.classList.toggle('on', on);
  put($$('.ico'), iconOf(t));
  put($$('b'), esc(t.name));
  const main = $$('.t');
  for (const k of ['template', 'run', 'menu']) delete main.dataset[k];
  main.dataset[!mine ? 'template' : panel ? 'run' : 'menu'] = mine ? t.id : t.file;
  if (mine) main.removeAttribute('aria-label'); else main.setAttribute('aria-label', `Add ${t.name}. ${t.description}`);
  put($$('small'), mine ? `${panel && on ? 'Running · ' : ''}${esc(surfaceText(t))}${t.source === 'cli' ? ' · from your tools folder' : ''}` : esc(t.description));
  li.changed = !!was && was !== kind;
  if (was !== kind) {
    $$('.end').innerHTML = !mine ? `<span class="plus">${I.plus}</span>`
      : `${panel ? '' : sp.toggle(esc(t.name), on, `data-run="${id}"`)}<button type="button" class="ib" data-menu="${id}" popovertarget="toolMenu" aria-expanded="false">${I.more}</button>`;
    if (was) { ease($$('.end'), { opacity: 0, transform: 'scale(.9)' }); ease($$('small'), { opacity: 0 }); }
  }
  $$('.sw')?.setAttribute('aria-checked', on);
  $$('.sw')?.setAttribute('aria-label', t.name);
  $$('.ib')?.setAttribute('aria-label', `More for ${t.name}`);
}
function toolMenu(id) {
  const t = S.tools[id], item = (attr, label, kind = '') => `<li><button type="button" ${attr}="${esc(id)}" class="${kind}">${label}</button></li>`;
  $('#toolMenu').innerHTML = `${t.description ? `<p>${esc(t.description)}</p>` : ''}<ul>${item('data-edit', 'Edit in chat')}${S.running[id] && t.surface === 'panel' ? item('data-end', 'Stop') : ''}${item('data-code', 'View code')}${t.source === 'cli' ? '' : item('data-delete', 'Delete', 'danger')}</ul>`;
}
function renderTools(view) {
  const fresh = !$('#tools');
  if (fresh) view.innerHTML = toolsShell();
  const list = $('#library'), focused = document.activeElement;
  const mine = Object.values(S.tools).sort((a, b) => b.updatedAt - a.updatedAt);
  // A ready-made one is not offered next to a tool of the same name.
  const plain = name => name.trim().toLowerCase(), have = new Set(mine.map(t => plain(t.name)));
  const ready = S.templates.map(t => ({ ...t, id: 'template:' + t.file })).filter(t => !S.tools[t.id] && !have.has(plain(t.name)));
  $('#tools').classList.toggle('none', !mine.length);
  $('#blank').classList.toggle('open', !mine.length);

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

// Settings is flat groups of rows: a label outside, one surface, nothing boxed inside it.
const API = [['anthropic', 'Anthropic', 'Claude models', claudeMark(18)], ['openai', 'OpenAI', 'Or any compatible service', gptMark(18)], ['builtin', 'Chrome built-in', 'Runs on this computer, no key', I.chip]];
function settingsView() {
  const s = S.settings, current = s.provider || 'claude-code';
  const open = S.api ?? (AGENTS[current] ? '' : current), saved = open === current;
  const row = (attrs, icon, name, sub, end = '') => `<button type="button" class="item" ${attrs}><span class="ico">${icon}</span><span class="t"><b>${name}</b><small>${sub}</small></span>${end}</button>`;
  const tick = on => `<span class="tick">${on ? I.check : ''}</span>`;
  const account = a => {
    const icon = a.agent === 'claude' ? claudeMark(18) : gptMark(18), app = APP[a.agent], on = !!AGENTS[current] && accountOf(s) === a.id;
    if (!a.installed) return row('disabled', icon, app, `Install ${app} to use your ${a.agent === 'claude' ? 'Claude' : 'ChatGPT'} plan`);
    if (!a.signedIn) return row(`data-sign-in="${a.agent}" data-account="${a.id}"`, icon, app, 'Not signed in · Sign in', I.right);
    return row(`data-use-account="${a.id}" aria-pressed="${on}"`, icon, esc(a.email || app), `${on ? 'In use · ' : ''}${esc(a.plan)} · ${app}`, tick(on));
  };
  const accounts = S.accounts?.filter(a => a.installed || !a.extra);
  const adding = S.signing ? `<div class="item"><span class="ico shine">${I.plug}</span><span class="t"><b>Finish signing in, in your browser</b><small>Pick the account you want to add</small></span><button type="button" class="btn small quiet press" data-cancel-sign-in>Cancel</button></div>`
    : row(`data-add-account aria-expanded="${S.adding}"`, I.plus, 'Add another account', 'Switch between them in the model menu', I.down)
      + (S.adding ? row('data-sign-in="claude"', claudeMark(18), 'Claude account', 'Opens Claude’s sign-in page') + (S.accounts.some(a => a.agent === 'codex' && a.installed) ? row('data-sign-in="codex"', gptMark(18), 'ChatGPT account', 'Opens ChatGPT’s sign-in page') : '') : '');
  const extra = AGENTS[current] && S.accounts?.find(a => a.extra && a.id === accountOf(s));
  const agent = (id, name, plan, icon) => row(`data-provider="${id}" aria-pressed="${id === current}"`, icon, name, id === current ? `In use · your ${plan}` : `Your ${plan}`, tick(id === current));
  const field = (id, label, type, value, hint) => `<label class="item"><span>${label}</span><input id="${id}" type="${type}" value="${esc(value || '')}" autocomplete="off" spellcheck="false" placeholder="${hint}"></label>`;
  const mine = s.apiProvider === open;
  const fields = open && open !== 'builtin' ? `<div class="panel-card group">${field('apiKey', 'API key', 'password', mine && s.apiKey, 'Paste your key')}
      ${field('model', 'Model', 'text', mine && s.apiModel, open === 'openai' ? 'Required' : 'Default')}${open === 'openai' ? field('baseUrl', 'Base URL', 'url', mine && s.baseUrl, 'api.openai.com/v1') : ''}</div>` : '';
  return `<div class="plain"><div class="tools-h"><h1>Settings</h1></div>
    <h2>Accounts</h2><div class="panel-card group">${!s.bridgeToken ? row('data-reconnect', I.plug, 'Connect Claude or ChatGPT', 'Use the plan you already pay for', I.right)
      : accounts ? accounts.map(account).join('') + adding : agent('claude-code', APP.claude, 'Claude plan', claudeMark(18)) + agent('codex', APP.codex, 'ChatGPT plan', gptMark(18))}</div>
    <p class="note">Chats run on this computer, on the plan you already pay for.</p>
    <h2>API key</h2><div class="panel-card group">${API.map(([id, name, sub, icon]) => row(`data-api="${id}" aria-expanded="${id === open}"`, icon, name, `${id === current ? 'In use · ' : ''}${sub}`, id === current ? tick(true) : I.down)).join('')}</div>
    ${open ? `<form id="api"><input type="hidden" id="provider" value="${open}">${fields}<button class="btn wide press">${open === 'builtin' ? 'Use this model' : 'Save'}</button></form>` : ''}
    <p class="note">API keys are billed per use, and stored only in this browser.</p>
    ${s.bridgeToken ? `<div class="panel-card group last">${extra ? `<button type="button" class="item danger" data-remove-account="${extra.id}">Remove ${esc(extra.email || 'this account')}</button>` : ''}<button type="button" class="item danger" data-disconnect>Disconnect agent</button></div>` : ''}</div>`;
}

// ---------- chatting ----------
async function keepChat() {
  if (!S.chat.messages.length) return;
  S.chats = [S.chat, ...S.chats.filter(c => c.id !== S.chat.id)].slice(0, 30);
  await local.set({ chats: S.chats, currentChat: S.chat.id });
}
function startChat(chat = newChat()) {
  S.busy?.controller.abort();
  hideViewer();
  Object.assign(S, { chat, busy: null, picked: null, draft: '', view: 'create', reconnect: false, first: false });
  local.set({ currentChat: chat.messages.length ? chat.id : null });
  render();
}

// History goes along as plain text. Only the current code and the current page are sent in full.
function conversation(page) {
  const all = S.chat.messages.filter(m => !m.error || m.fix);
  const tool = S.tools[S.chat.toolId];
  return all.map((m, i) => {
    if (m.role === 'assistant') return { role: 'assistant', content: m.error ? m.text : m.text + (m.toolId ? `\n[You wrote the tool "${m.name}"]` : '') };
    if (i < all.length - 1) return { role: 'user', content: m.text };
    const extra = [
      tool && `<current_tool>\n${tool.html}\n</current_tool>`,
      page && `<page url="${page.url}" title="${page.title.replace(/"/g, "'")}">\n${page.outline}</page>`,
      m.pickedDetail && `<picked selector="${m.pickedDetail.selector.replace(/"/g, "'")}">\n${m.pickedDetail.outline}</picked>`
    ].filter(Boolean);
    return { role: 'user', content: [...extra, m.text].join('\n\n') };
  });
}

async function ask(text) {
  if (!text || S.busy) return;
  const chat = S.chat;
  chat.title ||= text.length > 42 ? text.slice(0, 42).replace(/\s+\S*$/, '') + '…' : text;
  chat.messages.push({ role: 'user', text, picked: S.picked?.text, pickedDetail: S.picked });
  S.draft = ''; S.picked = null; S.first = false; S.fresh = 'ask';
  await answer(chat);
}

async function answer(chat) {
  const controller = new AbortController();
  const busy = S.busy = { doing: '', thought: '', read: '', text: '', shown: 0, began: Date.now(), seconds: 0, controller, asks: [], used: new Set() };
  const mine = () => S.busy === busy;
  const clock = setInterval(() => { if (mine()) renderLive(); }, 1000);
  const took = () => busy.seconds ||= Math.max(1, Math.round((Date.now() - busy.began) / 1000));
  // What it did, kept with the reply. Stays open if the reader opened it while it worked.
  const record = wrote => ({ seconds: took(), thought: busy.thought, read: busy.read, used: [...busy.used], wrote, open: mine() && !!$('#live .trail[data-open]') });
  const add = m => { chat.messages.push(m); };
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
    const connectors = picked();
    const live = {
      signal: controller.signal, connectors,
      onEvent: m => {
        if (m.type === 'approve') {
          if (chat.allowed?.includes(`${m.connector}/${m.tool}`) && m.readOnly) answerCall(busy, m, true);
          else busy.asks.push(m);
          if (mine()) renderLive();
          return;
        }
        if (m.thought) { busy.thought += m.thought; if (mine()) renderLive(); }
        if (!m.text) return;
        took();
        busy.doing = '';
        busy.text += m.text;
        if (mine()) reveal(busy);
      }
    };
    const settings = { ...S.settings, model: model() };
    const messages = conversation(page?.outline ? page : null);
    const system = systemPrompt(__ui.icons) + siteNotes(page?.host) + (connectors.length ? connectorPrompt(connectors.map(shortName)) : '');
    let reply = await complete(settings, system, messages, live);
    let { html, note } = extractTool(reply);
    let parsed;
    if (html) {
      try { parsed = parseTool(html); }
      catch (e) { // one automatic retry with the exact problem
        busy.text = ''; busy.shown = 0; busy.doing = 'Fixing a mistake'; if (mine()) renderLive();
        reply = await complete(settings, system, [...messages, { role: 'assistant', content: reply }, { role: 'user', content: `That did not load: ${e.message} Send the whole corrected tool.` }], live);
        ({ html, note } = extractTool(reply));
        if (!html) throw new Error('The tool could not be read. Try again.');
        parsed = parseTool(html);
      }
    }
    await revealed(busy);
    if (!mine()) return; // the user moved on
    if (!html) add({ role: 'assistant', text: reply.trim(), trail: record() });
    else {
      const old = S.tools[chat.toolId] ? chat.toolId : twin(parsed);
      const edit = !!old;
      const { id } = await send({ type: 'save', id: old, html });
      chat.toolId = id;
      await loadStatus();
      add({ role: 'assistant', text: note || 'Here it is.', toolId: id, name: parsed.name, trail: record(edit ? 'Updated the tool' : 'Wrote the tool') });
    }
  } catch (e) {
    if (!mine()) return;
    if (e.name === 'AbortError') add({ role: 'assistant', text: proseOf(busy.text) || 'Stopped.', trail: record(), stopped: true });
    else add({ role: 'assistant', text: e.message, error: true, offline: e.offline });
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
    dialog.querySelector('form').onsubmit = e => resolve(e.submitter?.value === 'yes');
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
  } catch (e) { toast(e.message); }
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
function grow() {
  const t = $('#msg');
  if (t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 168) + 'px'; }
}
const on = {
  view: b => { $('#models').hidePopover(); S.view = b.dataset.view; S.api = null; S.adding = false; render(); if (S.view === 'settings') refreshAccounts(); },
  new: () => startChat(),
  stop: () => S.busy?.controller.abort(),
  pick: () => { $('#more').hidePopover(); pickElement(); },
  choose: b => {
    const c = S.choices[b.dataset.choose], next = { ...S.settings, provider: c.provider };
    $('#models').hidePopover();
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
  fix: b => ask(`Running it gave this error: ${S.chat.messages[b.dataset.fix].fix} Fix it.`),
  end: b => { $('#toolMenu').hidePopover(); send({ type: 'stop', id: b.dataset.end }).then(refresh); },
  run: b => S.running[b.dataset.run] && S.tools[b.dataset.run].surface !== 'panel' ? send({ type: 'stop', id: b.dataset.run }).then(refresh) : runTool(b.dataset.run),
  code: b => { $('#toolMenu').hidePopover(); showCode(S.tools[b.dataset.code].html); },
  trail: b => {
    const box = b.parentElement, open = box.toggleAttribute('data-open');
    b.setAttribute('aria-expanded', open);
    box.querySelector('.fold').classList.toggle('open', open);
  },
  menu: b => {
    if (!b.matches('.ib')) return b.closest('li').querySelector('.ib').click(); // the name opens it too
    for (const other of document.querySelectorAll('#library .ib')) other.style.anchorName = '';
    b.style.anchorName = '--tool';
    toolMenu(S.menu = b.dataset.menu);
  },
  edit: b => {
    $('#toolMenu').hidePopover();
    const chat = S.chats.find(c => c.toolId === b.dataset.edit);
    startChat(chat || { ...newChat(b.dataset.edit), title: S.tools[b.dataset.edit].name, messages: [{ role: 'assistant', text: 'What should change?', toolId: b.dataset.edit, name: S.tools[b.dataset.edit].name }] });
  },
  delete: async b => {
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Delete it?'; return; }
    $('#toolMenu').hidePopover();
    await send({ type: 'remove', id: b.dataset.delete }); refresh();
  },
  template: async b => {
    const t = S.templates.find(t => t.file === b.dataset.template);
    const { id } = await send({ type: 'save', id: 'template:' + t.file, html: t.html, source: 'template' });
    await loadStatus();
    runTool(id);
  },
  allow: b => {
    const busy = S.busy, call = busy?.asks.shift();
    if (!call) return;
    if (b.dataset.allow === 'chat') (S.chat.allowed ||= []).push(`${call.connector}/${call.tool}`);
    answerCall(busy, call, b.dataset.allow !== 'no');
    renderLive();
  },
  manageConnectors: () => chrome.tabs.create({ url: 'https://claude.ai/settings/connectors' }),
  copyText: b => copyText(b, S.chat.messages[b.dataset.copyText].text),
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
    S.busy?.controller.abort();
    await send({ type: 'unpair' }).catch(() => {});
    const { bridgePort, name } = S.settings;
    S.view = 'create';
    await saveSettings({ bridgePort, name });
  },
  chat: b => { $('#recents').hidePopover(); startChat(S.chats.find(c => c.id === b.dataset.chat)); },
  clearChats: async () => { $('#recents').hidePopover(); S.chats = []; await local.remove(['chats', 'currentChat']); startChat(); }
};
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (e.isTrusted) document.documentElement.toggleAttribute('data-still', S.still = !e.detail);
  for (const key in b.dataset) if (on[key]) { on[key](b); return; }
});
$('#view').addEventListener('input', e => {
  if (e.target.id !== 'msg') return;
  const was = !!S.draft.trim();
  S.draft = e.target.value;
  grow();
  if (was !== !!S.draft.trim()) renderComposer();
});
$('#view').addEventListener('keydown', e => { if (e.target.id === 'msg' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); } });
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
  toast('Saved');
});
$('#recents').addEventListener('beforetoggle', e => {
  if (e.newState === 'open') $('#recents').innerHTML = `<h2>Recent chats</h2><ul>${unique(S.chats, c => c.title.toLowerCase(), c => c.id === S.chat.id).map(c => `<li><button type="button" data-chat="${esc(c.id)}"${c.id === S.chat.id ? ' aria-current="true"' : ''}>${esc(c.title)}</button></li>`).join('')}</ul><button type="button" class="link" data-clear-chats>Clear all</button>`;
});
$('#more').addEventListener('beforetoggle', e => { if (e.newState === 'open') loadConnectors(); });
$('#models').addEventListener('beforetoggle', e => { if (e.newState === 'open') { modelsMenu(); refreshAccounts(); } });
$('#toolMenu').addEventListener('toggle', e => {
  for (const b of document.querySelectorAll('#library .ib')) b.setAttribute('aria-expanded', e.newState === 'open' && b.dataset.menu === S.menu);
});
// A connector needs Claude, so turning one on in another chat switches it to Claude.
$('#more').addEventListener('change', e => {
  const here = canConnect(), others = here ? (S.settings.connectors || []).filter(n => n !== e.target.value) : [];
  const next = { ...S.settings, connectors: e.target.checked ? [...others, e.target.value] : others };
  if (!here) {
    const a = S.accounts.find(a => a.id === connectorAccount());
    Object.assign(next, { provider: 'claude-code', account: a.id, model: a.models.some(m => m.id === 'claude-sonnet-5-5') ? 'claude-sonnet-5-5' : a.models[0]?.id });
    toast('Switched to Claude to use connectors');
  }
  saveSettings(next);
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
    if (S.chat.messages.some(n => n.fix === text)) return;
    S.chat.messages.push({ role: 'assistant', error: true, fix: text, text: `The tool ran into a problem: ${text}` });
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
  for (const [id, icon] of [['#chats', I.side], ['#newChat', I.edit], ['#top [data-view=settings]', I.gear], ['#back', I.left], ['#viewerEdit', I.edit]]) $(id).innerHTML = icon;
  const stored = await local.get(['chats', 'currentChat', 'accounts', 'builtin', 'logos', 'favicons']);
  Object.assign(logos, stored.logos);
  Object.assign(favicons, stored.favicons);
  S.builtin = !!stored.builtin; // asking Chrome can take a while, so last time's answer is used until it replies
  S.settings = tidy(await getSettings()); // not saved: connecting later should still feel like the first time
  S.accounts = stored.accounts || null;
  S.chats = stored.chats || [];
  S.chat = S.chats.find(c => c.id === stored.currentChat) || newChat();
  S.page = await currentPage().catch(() => null);
  await loadStatus();
  // Panel tools end when their panel closes, so clear any left marked as running.
  if ((await chrome.runtime.getContexts({})).filter(c => c.documentUrl?.includes('/panel.html')).length < 2) {
    for (const id in S.running) if (S.tools[id]?.surface === 'panel') { await send({ type: 'stop', id }).catch(() => {}); delete S.running[id]; }
  }
  render();
  moreMenu();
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
