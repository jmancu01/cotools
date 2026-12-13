import { PARTS } from './registry.js';
import { toolBlock } from './block.js';

const main = document.querySelector('main'), esc = s => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const section = (id, title, text, body) => `<section id="${id}"><h2>${title}</h2><p>${text}</p>${body}</section>`;
const FILL = /^<(table|div>|form|(div|ul|pre)[^>]*data-ui="(search|list|card|tabs|stack|note|grid|code)")|data-grow/;
const cell = p => `<article class="cell" id="${p.name}"><div class="head"><h3>${p.name[0].toUpperCase() + p.name.slice(1)}</h3><button data-ui="button" data-size="small" data-variant="ghost" data-code aria-expanded="false">Code</button></div>
  <div class="live"><div class="${FILL.test(p.example) ? 'fill' : ''}">${p.example}</div></div>${p.not ? `<p class="rule">Not for: ${esc(p.not[0][0].toLowerCase() + p.not[0].slice(1))}. Use ${esc(p.not[2])}.</p>` : ''}<pre data-ui="code" hidden>${esc(p.example)}</pre></article>`;
const TEXT = [['--ink', 'The price on this page is in dollars.'], ['--ink-2', 'Rates from this morning.'], ['--ok', 'Connected'], ['--warn', 'Needs permission'], ['--danger', 'Could not load the rates.']], ON = ['--surface', '--bg', '--inset'];
const groups = [...new Set(PARTS.map(p => p.group))];

main.innerHTML = section('chat', 'In the chat', 'What a reply ships. Open Customize and change it: the tool keeps working, because only tokens move.', '<div class="chats"><div class="chat"></div><div class="chat"></div></div>')
  + section('color', 'Colour and shape', 'Named by job. Ratios are measured from this page; text needs 4.5.', `<div class="cells"><div class="cell wide"><table class="pairs"><thead><tr><th>Text</th>${ON.map(o => `<th data-num>${o}</th>`).join('')}</tr></thead><tbody>${TEXT.map(([v, t]) => `<tr><td style="color:var(${v})">${t} <small>${v}</small></td>${ON.map(o => `<td data-num data-pair="${v} ${o}" style="background:var(${o});color:var(${v})"></td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="cell"><div class="live"><div data-ui="row" data-gap="large">${['--r-s', '--r-m', '--r-l'].map(r => `<div style="width:64px;height:64px;border-radius:var(${r});background:var(--inset);box-shadow:var(--ring)"></div>`).join('')}</div></div><p class="rule">--r-s, --r-m, --r-l</p></div>
    <div class="cell"><div class="live"><div data-ui="row" data-gap="large">${['--ring', '--raised', '--float'].map(r => `<div style="width:64px;height:64px;border-radius:var(--r-m);background:var(--surface);box-shadow:var(${r})"></div>`).join('')}</div></div><p class="rule">--ring, --raised, --float</p></div>
    <div class="cell"><div class="live"><div data-ui="row">${__ui.icons.map(n => `<i data-ui="icon" data-name="${n}" data-tip="${n}"></i>`).join('')}</div></div><p class="rule">${__ui.icons.length} icons</p></div></div>`)
  + groups.map(g => section(g.toLowerCase().replace(/\W/g, '-'), g, { Actions: 'Press, hold and choose.', Fields: 'Labels, hints and errors are wired up for you.', Choices: 'Switches and segments can be dragged as well as clicked.', Layout: 'Space comes from these, not from margins.', Overlays: 'Open above the page, close with Escape, return focus where it was.', Data: 'Drag to reorder, swipe left to remove.', Status: 'Say what is happening in words, not only in colour.', Conversation: 'For tools that talk back.', App: 'What the extension’s own screens are built from.' }[g], `<div class="cells">${PARTS.filter(p => p.group === g).map(cell).join('')}</div>`)).join('')
  + section('together', 'Together', 'One side panel screen made only from the parts above.', `<div class="phone"><div data-ui="row" data-align="between"><h2>Your tools</h2><button data-ui="button" data-variant="primary" data-size="small" data-icon="plus">New tool</button></div>
    <div data-ui="search"><input type="search" placeholder="Search tools"></div>
    <ul data-ui="list" data-sortable>${[['eye-off', 'Hide sponsored flights', 'On · skylark.example', 1], ['text', 'Show every price in euros, pounds and Argentine pesos', 'Off · All websites'], ['clock', 'Remind me to stretch', 'On · Every 30 minutes', 1]].map(([i, n, w, on]) => `<li data-ui="item"><i data-ui="icon" data-name="${i}"></i><div><b>${n}</b><small>${w}</small></div><input type="checkbox" data-ui="switch" aria-label="${n}"${on ? ' checked' : ''}></li>`).join('')}</ul>
    <div data-ui="note"><i data-ui="icon" data-name="info"></i><div>Nothing changes on a page until you press Run.</div></div>
    <form data-ui="ask"><textarea placeholder="What should change?"></textarea><button></button></form></div>`);
document.querySelector('.top nav').innerHTML = [['chat', 'Chat'], ['color', 'Colour'], ...groups.map(g => [g.toLowerCase().replace(/\W/g, '-'), g]), ['together', 'Together']].map(([id, l]) => `<a href="#${id}">${l}</a>`).join('');

const ui = globalThis.ui = __ui.mount(document.body);

// ---------- the chat block ----------
const blocks = [];
const load = f => fetch(`../templates/${f}`).then(r => r.text());
for (const [i, [file, said, reply]] of [['currency.html', 'Convert prices while I shop', 'Here’s a converter that stays on the page. Select a price and it fills in by itself.'], ['color-picker.html', 'I want to grab colours from sites', 'Here’s a colour picker. Click anywhere on screen to read a colour, then copy it.']].entries()) {
  const box = document.querySelectorAll('.chats > .chat')[i];
  box.innerHTML = `<div data-ui="message" data-from="user">${said}</div><div data-ui="response"><p>${reply}</p></div>`;
  load(file).then(html => { const block = toolBlock({ html, onRun: () => { ui.toast('This is where the tool starts'); } }); blocks.push(block); box.append(block); });
}

// ---------- live demos ----------
const wait = ms => new Promise(r => setTimeout(r, ms));
main.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.code != null) { const pre = b.closest('.cell').querySelector('pre:last-child'); pre.hidden = !pre.hidden; b.setAttribute('aria-expanded', !pre.hidden); }
  if (b.dataset.demo === 'toast') ui.toast('Tool saved');
  if (b.dataset.demo === 'undo') ui.toast('Tab closed', { action: 'Undo', onAction: () => ui.toast('Tab restored') });
  if (b.dataset.demo === 'busy') { await ui.busy(b, wait(1400)); ui.toast('Rates loaded'); }
  if (b.dataset.demo === 'confirm' && await ui.confirm({ title: 'Delete this tool?', body: 'It stops on every page. You can’t undo this.', action: 'Delete', tone: 'danger' })) ui.toast('Tool deleted');
});
main.addEventListener('confirm', () => ui.toast('History cleared'));
main.addEventListener('submit', e => { const t = e.target.querySelector('[data-ui=ask] textarea'); ui.toast(e.target.matches('[data-ui=ask]') ? 'Sent' : 'Saved'); if (t) t.value = ''; if (e.target.matches('[data-ui=ask]')) e.target.querySelector('textarea').value = ''; });
main.addEventListener('reorder', e => console.log('reorder', e.detail.from, e.detail.to));

// ---------- contrast, read from what is on screen ----------
const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
const hex = color => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); return '#' + [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join(''); };
const measure = () => document.querySelectorAll('[data-pair]').forEach(td => { const s = getComputedStyle(td), n = __ui.contrast(hex(s.color), hex(s.backgroundColor)); td.textContent = n.toFixed(1); td.toggleAttribute('data-low', n < 4.5); });

// ---------- theme ----------
let theme = {};
const apply = change => { theme = { ...theme, ...change }; ui.theme(theme); blocks.forEach(b => { b.shadowRoot.querySelector('.tool-block').dataset.mode = theme.mode || 'light'; }); document.documentElement.style.colorScheme = { dark: 'dark', auto: 'light dark' }[theme.mode] || 'light'; measure(); };
document.getElementById('theme').addEventListener('change', e => { if (e.target.dataset.key) apply({ [e.target.dataset.key]: e.target.value }); });
document.getElementById('accent').addEventListener('input', e => apply({ accent: e.target.value }));
document.getElementById('no-accent').addEventListener('click', () => apply({ accent: undefined }));
globalThis.setTheme = apply;
measure();
document.documentElement.dataset.ready = '';
