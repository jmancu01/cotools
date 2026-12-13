// Visual prototype only. No AI, no bridge, no network. Replies are canned.
const PROMPT = `Connect yourself to the ${sp.name} extension in my Chrome. Run \`${sp.cmd} connect K7F2-9QDM\`, keep it running, and tell me when it says Connected.`;
const SAMPLE = 'Hide the sponsored flights';
const esc = s => s.replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const NAME = { claude: 'Claude', gpt: 'ChatGPT' }, APP = { claude: 'Claude Code', gpt: 'Codex' };

// ---------- the web page being edited ----------
const FLIGHTS = [
  ['07:05 – 11:40','Atlantic Coastways','3h 35m','Direct','$184'],
  ['09:20 – 18:55','Royal Meridian International Airways operated by Norlandair Regional','8h 35m','1 stop, Frankfurt','$129',1],
  ['10:15 – 14:50','Tagus Air','3h 35m','Direct','$201'],
  ['12:40 – 17:20','Atlantic Coastways','3h 40m','Direct','$176'],
  ['06:00 – 21:30','Budgetline','14h 30m','2 stops','$98',1],
  ['15:30 – 20:05','Tagus Air','3h 35m','Direct','$219'],
  ['18:10 – 22:45','Atlantic Coastways','3h 35m','Direct','$165'],
  ['19:55 – 07:10','Norlandair','10h 15m','1 stop, Madrid','$142',1],
];
const site = pick => `<div class="site"><header><span class="brand">Skylark</span><span class="trip">Berlin to Lisbon<br>Fri 15 Jan, 1 traveller</span></header>
<h1>Flights to Lisbon</h1><p class="sub">Prices include taxes and one cabin bag.</p>
${FLIGHTS.map(([t,a,d,s,p,ad]) => { const tag = pick ? 'button type="button"' : 'div'; return `<${tag} class="row${ad?' ad':''}"><b>${t}</b><span class="air"><span>${a}</span>${ad?'<small class="tag">Sponsored</small>':''}</span><small>${d}<br>${s}</small><span class="price">${p}</span></${pick?'button':'div'}>`; }).join('')}</div>`;

const win = ({ own, page, panel, cls = '' }) => `<div class="win ${cls}"><div class="tabs" aria-hidden="true"><span class="lights"><i></i><i></i><i></i></span>
${own ? `<div class="tab"><i class="fav"></i><span>Flights to Lisbon</span></div><div class="tab on">${sp.mark(16)}<span>${own}</span></div>` : `<div class="tab on"><i class="fav"></i><span>Flights to Lisbon, 15 Jan | Skylark</span></div>`}</div>
<div class="bar"><div class="url" aria-hidden="true">${own ? sp.name : 'skylark.example/flights/ber-lis'}</div><button type="button" class="ext" data-toggle-panel aria-label="Open or close the ${sp.name} side panel">${sp.mark(18)}</button></div>
<div class="body"><div class="page">${page}</div>${panel ? aside(panel) : ''}</div></div>`;
const aside = html => `<aside class="panel" aria-label="${sp.name} side panel">${phead()}${html}</aside>`;
const phead = () => `<div class="phead">${sp.word(16)}${S.agent && S.phase !== 'connected' ? `<nav class="pills" aria-label="${sp.name}">${[['create', 'Create'], ['tools', 'Tools']].map(([id, l]) => `<button type="button" data-view="${id}"${S.view === id ? ' aria-current="page"' : ''}>${l}</button>`).join('')}</nav>` : ''}</div>`;
// Everything except the tool made in the chat is sample data.
const where = t => `${t[2] ? 'On' : 'Off'} · ${t[1]}`;
const toolsView = () => `<div class="tools-v"><div class="tools-h"><h2>Your tools</h2>${sp.button('New tool', { kind: 'small', attrs: 'data-new' })}</div><ul class="panel-card">${S.tools.map((t, i) => sp.toolRow({ name: t[0], where: where(t), on: t[2], icon: t[3], action: sp.toggle(t[0], t[2], `data-tool="${i}"`) })).join('')}</ul></div>`;
const status = t => `<p class="status" role="status" data-status>${t}</p>`;
const agents = () => sp.pills([['claude', APP.claude, claudeMark(15)], ['gpt', APP.gpt, gptMark(15)]], S.pick, 'data-pick-agent');
const connect = () => `<div class="panel-card">${agents()}<div class="box-in"><ol class="steps"><li>Copy the prompt</li><li><span>Paste it into <span data-app>${APP[S.pick]}</span></span></li><li>Come back here, it connects by itself</li></ol>${sp.prompt(PROMPT)}${sp.copyButton('Copy prompt')}${status('Uses the plan you already pay for. No API key.')}</div></div>`;
const join = () => `<div class="join"><h2 class="two"><b>Connect your agent.</b> One prompt, then you can change any page.</h2>${connect()}</div>`;

// ---------- chat skins ----------
const off = 'aria-disabled="true" title="Not wired in this prototype"';
const composer = (a, ph, small) => a === 'claude'
? `<form class="box" data-ask><label class="sr" for="msg">Message Claude</label><textarea id="msg" rows="1" placeholder="${ph}"></textarea><div class="tools"><button type="button" class="ib" aria-label="Add files" ${off}>${I.plus}</button><span class="ctx">${I.page}<span>This page</span></span><button type="button" class="model" ${off}>Sonnet 5.5 ${small?'':'<em>Adaptive</em>'}${I.down}</button><button type="button" class="ib" data-voice aria-label="Voice" ${off}>${I.wave}</button><button class="go press" aria-label="Send message" hidden>${I.up}</button></div></form>`
: `<form class="box" data-ask><label class="sr" for="msg">Message ChatGPT</label><textarea id="msg" rows="1" placeholder="${ph}"></textarea><div class="tools"><button type="button" class="ib" aria-label="Add files" ${off}>${I.plus}</button><span class="ctx">${I.page}<span>This page</span></span><span class="grow"></span><button type="button" class="ib" aria-label="Dictate" ${off}>${I.mic}</button><button type="button" class="go" data-voice aria-label="Voice mode" ${off}>${I.voice}</button><button class="go press" aria-label="Send message" hidden>${I.up}</button></div></form>`;
const chips = [[I.eye,'Hide something',SAMPLE],[I.text,'Change the text','Show every price in euros'],[I.spark,'Restyle it','Make the list easier to scan']]
  .map(([i,l,v]) => `<button type="button" class="chip press" data-fill="${v}">${i}${l}</button>`).join('');
const header = (a, title) => a === 'claude'
? `<div class="ch"><span class="title">${title || ''}${title ? I.down : ''}</span><button type="button" class="ib" data-new aria-label="New chat">${I.edit}</button></div>`
: `<div class="ch"><span class="title">ChatGPT ${I.down}</span><button type="button" class="ib" data-new aria-label="New chat">${I.edit}</button></div>`;
const hello = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
const create = a => `<div class="chat ${a}">${header(a)}<div class="empty"><h2 class="greet">${a === 'claude' ? claudeMark(28) + `<span>${hello()}, Fran</span>` : 'What are you working on?'}</h2>${composer(a, a === 'claude' ? 'How can I help you today?' : 'Ask anything')}<div class="chips">${chips}</div></div></div>`;
const reply = a => `<p class="step">${a === 'claude' ? 'Read the page, wrote a tool' : 'Thought for 6s'}${I.right}</p>
<p class="say">${a === 'claude' ? 'This page has three sponsored flights mixed in with the real results. I made a tool that hides them whenever you’re on Skylark.' : 'Done. I found three sponsored flights in the results and made a tool that hides them on Skylark.'}</p>
<div class="tool"><div><b>Hide sponsored flights</b><small>Tool for skylark.example</small></div>${a === 'claude' ? `<button type="button" class="run press" data-run aria-pressed="${S.running}">${S.running?'Stop':'Run'}</button><span class="sheet" aria-hidden="true">${I.eye}</span>` : `<span class="sheet" aria-hidden="true">${I.eye}</span><button type="button" class="run press" data-run aria-pressed="${S.running}">${S.running?'Stop':'Run'}</button>`}</div>
<p class="say">Press Run to try it. Want me to hide flights with two stops as well?</p>
<div class="acts" style="margin-top:10px">${[['Copy',I.copy],['Good response',I.like],['Try again',I.retry]].map(([l,i]) => `<button type="button" class="ib" aria-label="${l}" ${off}>${i}</button>`).join('')}</div>${a === 'claude' ? `<div class="sig">${claudeMark(26)}</div>` : ''}`;
const chat = a => `<div class="chat ${a}">${header(a, 'Hide sponsored flights')}<div class="log" aria-live="polite"><p class="me">${esc(S.ask)}</p>${S.phase === 'working' ? `<div class="work" aria-label="Working">${a === 'claude' ? claudeMark(26) : '<div class="ball"></div>'}</div>` : reply(a)}</div><div class="foot">${composer(a, a === 'claude' ? 'Reply…' : 'Ask anything', 1)}<p class="fine">${a === 'claude' ? 'Claude is AI and can make mistakes. Please double-check responses.' : 'ChatGPT can make mistakes. Check important info.'}</p></div></div>`;

// ---------- scenes ----------
const part = (html, code, cls = '') => `<section class="part ${cls}"><div>${html}</div><code>${esc(code)}</code></section>`;
const scenes = {
  web: () => win({ own: `Welcome to ${sp.name}`, cls: 'full', page: `<div class="web dark"><canvas data-logo="hero" aria-hidden="true"></canvas><div class="hero">${sp.word(22)}<h1 class="two"><b>Change any website by asking.</b> Connect Claude or ChatGPT with one prompt.</h1></div>
    <div class="side"><div class="progress" aria-hidden="true"><i></i></div>${connect()}</div></div>` }),
  page: () => win({ cls: 'full', page: `<div class="pick"><div class="hint"><span>${sp.mark(18)}Click anything you want to change</span></div>${site(1)}</div>` }),
  parts: () => win({ own: `${sp.name} parts`, cls: 'full', page: `<div class="parts"><div class="in"><h1 class="two"><b>One kit for every tool.</b> The app is built from these parts. Later, the tools people make can be too.</h1><div class="grid">
    ${part('<canvas data-logo="art" role="img" aria-label="Splodge logo in black liquid glass"></canvas>', 'sp.liquidLogo(canvas)', 'ink dark')}
    ${part(`<div class="sizes">${[64, 32, 24, 16].map(sp.mark).join('')}</div>`, 'sp.mark(32)')}
    ${part(sp.word(34), 'sp.word(34)')}
    ${part(sp.button('Run tool') + '', "sp.button('Run tool')")}
    ${part(sp.copyButton('Copy prompt', ''), "sp.copyButton('Copy prompt')")}
    ${part(sp.pills([['a', 'This page'], ['b', 'This site'], ['c', 'Everywhere']], 'a', 'data-demo-pill'), 'sp.pills([[id, label]], current)')}
    ${part(sp.toggle('Demo switch', true, 'data-demo-toggle'), "sp.toggle('Hide ads', true)")}
    ${part(`<ul class="panel-card w100">${sp.toolRow({ name: 'Keep my last five copied colours and show them', where: 'On · All websites', on: true })}</ul>`, 'sp.toolRow({ name, where, on })')}
    ${part(sp.toast('Tool saved'), "sp.toast('Tool saved')")}
    ${part(`<div class="w100 dark" style="background:none">${sp.ask({ placeholder: 'What should change?', attrs: 'data-demo-ask' })}</div>`, 'sp.ask({ placeholder })')}
  </div></div></div>` }),
};
const ORDER = ['web', 'claude', 'gpt', 'page', 'parts'];
function mountLogos() {
  stage.querySelectorAll('canvas[data-logo]').forEach(c => sp.liquidLogo(c, c.dataset.logo === 'hero' ? { at: () => innerWidth > 900 ? .25 : .5, y: innerWidth > 900 ? .12 : .4, scale: innerWidth > 900 ? .6 : .34 } : { scale: .8 }));
}

// ---------- state ----------
const stage = document.getElementById('stage'), sim = document.getElementById('sim');
let S, run = 0;
const $ = s => stage.querySelector(s);
function setPhase(p) { S.phase = p; stage.dataset.phase = p; sim.hidden = p !== 'waiting'; }
function start(v) {
  run++;
  const scene = ORDER[v];
  S = { v, agent: NAME[scene] ? scene : null, pick: 'claude', ask: '', running: false, made: false, view: 'create', tools: [['Show prices in euros', 'All websites', false, I.text], ['Remind me to stretch', 'Every 30 minutes', true, I.tool], ['Keep my last five copied colours and show them beside the address bar', 'All websites', false, I.spark]] };
  if (S.agent) return showCreate();
  setPhase('idle'); stage.innerHTML = scenes[scene](); mountLogos();
}
function showPanel(html) {
  // Keep the page mounted so it never flashes or loses its scroll.
  const p = $('.panel');
  if (p && $('.site') && !$('.pick') && !p.hidden) p.innerHTML = phead() + html;
  else stage.innerHTML = win({ page: site(), panel: html });
  $('.page').classList.toggle('clean', S.running);
}
function focusBox() { if (matchMedia('(pointer:fine)').matches) $('#msg')?.focus({ preventScroll: true }); }
function showCreate() { S.view = 'create'; S.ask = ''; setPhase('create'); showPanel(create(S.agent)); focusBox(); }
function ask(text) {
  const id = run; S.ask = text; setPhase('working'); showPanel(chat(S.agent));
  setTimeout(() => { if (id !== run || S.phase !== 'working') return; setPhase('reply');
    if (!S.made) { S.made = true; S.tools.unshift(['Hide sponsored flights', 'skylark.example', false, I.eye]); }
    if (S.view === 'create') { showPanel(chat(S.agent)); focusBox(); } else showPanel(toolsView()); }, 1600);
}
async function copy(btn) {
  let ok = true;
  try { await navigator.clipboard.writeText(PROMPT); }
  catch { const t = Object.assign(document.createElement('textarea'), { value: PROMPT }); document.body.append(t); t.select(); ok = document.execCommand('copy'); t.remove(); btn.focus(); }
  if (!ok) { const s = $('[data-status]'); if (s) s.textContent = 'Couldn’t copy. Select the prompt and press ⌘C.'; return; }
  btn.classList.add('copied'); clearTimeout(btn.t); btn.t = setTimeout(() => btn.classList.remove('copied'), 1500);
  if (S.phase !== 'idle' || ORDER[S.v] === 'parts') return;
  setPhase('waiting'); progress(.66);
  const s = $('[data-status]'); if (s) s.innerHTML = '<span class="wait-dot"></span>Waiting for your agent…';
}
const progress = p => $('.progress')?.style.setProperty('--p', p);
function connected(agent) {
  const id = run; S.agent = agent; setPhase('connected'); progress(1);
  const s = $('[data-status]'); if (s) s.textContent = 'Opening your chat…';
  $('.win').insertAdjacentHTML('beforeend', sp.toast(`${NAME[agent]} connected`));
  setTimeout(() => { if (id === run) S.ask ? ask(S.ask) : showCreate(); }, 1300);
}
sim.addEventListener('click', e => { if (e.target.closest('button')) connected(S.pick); });

function openPop(row) {
  if (S.phase !== 'idle') return;
  $('.pop')?.remove(); stage.querySelectorAll('.sel').forEach(r => r.classList.remove('sel')); row.classList.add('sel');
  const pg = $('.page'), r = row.getBoundingClientRect(), p = pg.getBoundingClientRect(), ad = row.classList.contains('ad');
  const pop = document.createElement('div'); pop.className = 'pop dark';
  pop.innerHTML = sp.ask({ placeholder: 'What should change?', value: ad ? SAMPLE : '', attrs: 'data-pick' });
  const above = p.bottom - r.bottom < 340 && r.top - p.top > 340;
  pop.style.setProperty('--o', above ? 'bottom' : 'top'); pop.style.left = r.left - p.left + 'px';
  // Anchored by its near edge, so it grows away from the row.
  if (above) pop.style.bottom = pg.clientHeight - (r.top - p.top) - pg.scrollTop + 8 + 'px'; else pop.style.top = r.bottom - p.top + pg.scrollTop + 8 + 'px';
  $('.pick').append(pop); const t = pop.querySelector('textarea'); t.focus({ preventScroll: true }); t.select(); pop.row = row;
}
function popConnect(text) {
  S.ask = text;
  $('.pop').innerHTML = `<div class="pop-c"><div><h2>Connect your agent to make this change</h2><p class="said">“${esc(text)}”</p></div>${agents()}${sp.prompt(PROMPT)}${sp.copyButton('Copy prompt')}${status(`<span>Paste it into <span data-app>${APP[S.pick]}</span></span>`)}</div>`;
  $('.pop [data-copy]').focus({ preventScroll: true });
  $('.pop').scrollIntoView({ block: 'nearest' });
}
stage.addEventListener('click', e => {
  const q = s => e.target.closest(s); let b;
  if (b = q('[data-copy]')) copy(b);
  else if (b = q('[data-pick-agent]')) { S.pick = b.dataset.pickAgent; stage.querySelectorAll('[data-pick-agent]').forEach(x => x.setAttribute('aria-pressed', x.dataset.pickAgent === S.pick)); stage.querySelectorAll('[data-app]').forEach(x => { x.textContent = APP[S.pick]; }); }
  else if (q('[data-toggle-panel]')) { const p = $('.panel'); if ($('.web')) { run++; setPhase('idle'); stage.innerHTML = win({ page: site(), panel: join() }); } else if (p) p.hidden = !p.hidden; else $('.body').insertAdjacentHTML('beforeend', aside(join())); }
  else if (b = q('[data-demo-pill]')) b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
  else if (b = q('[data-demo-toggle]')) b.setAttribute('aria-checked', b.getAttribute('aria-checked') !== 'true');
  else if (b = q('[data-fill]')) { const t = $('#msg'); t.value = b.dataset.fill; t.dispatchEvent(new Event('input', { bubbles: true })); t.focus(); }
  else if (q('[data-new]')) { run++; showCreate(); }
  else if (b = q('[data-view]')) { S.view = b.dataset.view; showPanel(S.view === 'tools' ? toolsView() : S.ask ? chat(S.agent) : create(S.agent)); $(`[data-view=${S.view}]`).focus(); }
  else if (b = q('[data-tool]')) { const t = S.tools[b.dataset.tool], li = b.closest('li'); t[2] = !t[2]; b.setAttribute('aria-checked', t[2]); li.classList.toggle('on', t[2]); li.querySelector('small').textContent = where(t); if (S.made && b.dataset.tool === '0') { S.running = t[2]; $('.page').classList.toggle('clean', S.running); } }
  else if (b = q('[data-run]')) { S.running = !S.running; S.tools[0][2] = S.running; b.setAttribute('aria-pressed', S.running); b.textContent = S.running ? 'Stop' : 'Run'; $('.page').classList.toggle('clean', S.running); }
  else if (b = q('.pick .row')) openPop(b);
});
stage.addEventListener('input', e => {
  const t = e.target, has = !!t.value.trim();
  if (t.id === 'chg') t.form.querySelector('.send').disabled = !has;
  if (t.id === 'msg') { t.form.querySelector('[data-voice]').hidden = has; t.form.querySelector('[type=submit],.go:not([data-voice])').hidden = !has; }
  t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 168) + 'px';
});
stage.addEventListener('submit', e => { e.preventDefault(); if (e.target.matches('[data-demo-ask]')) return; const t = e.target.querySelector('textarea'), v = t.value.trim(); if (!v || S.phase === 'working') return; e.target.matches('[data-pick]') ? popConnect(v) : ask(v); });
stage.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.matches('textarea')) { e.preventDefault(); e.target.form.requestSubmit(); }
  if (e.key === 'Escape' && $('.pop') && S.phase === 'idle') { const p = $('.pop'); p.row.classList.remove('sel'); p.row.focus(); p.remove(); S.ask = ''; }
});

// ---------- picker wiring ----------
const picker = document.querySelector('.proto-picker'), highlight = picker.querySelector('.proto-picker-highlight');
const items = [...picker.querySelectorAll('.proto-picker-item:not(.proto-picker-replay)')], replay = picker.querySelector('.proto-picker-replay');
let current = 0;
function moveHighlight() { const el = items[current]; highlight.style.width = el.offsetWidth + 'px'; highlight.style.transform = `translateX(${el.offsetLeft}px)`; }
function mount(i) { stage.innerHTML = ''; requestAnimationFrame(() => start(i)); }
function setActive(i) {
  if (i < 0 || i >= items.length) return; current = i;
  items.forEach((el, j) => { el.toggleAttribute('data-active', j === i); if (j === i) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current'); });
  moveHighlight(); const url = new URL(location); url.searchParams.set('v', i + 1); history.replaceState(null, '', url); mount(i);
}
items.forEach((el, i) => el.addEventListener('click', () => setActive(i)));
replay.addEventListener('click', () => mount(current)); window.addEventListener('resize', moveHighlight);
document.addEventListener('keydown', e => {
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return; const num = parseInt(e.key, 10);
  if (num >= 1 && num <= items.length) setActive(num - 1);
  else if (e.key === 'ArrowRight') setActive((current + 1) % items.length);
  else if (e.key === 'ArrowLeft') setActive((current - 1 + items.length) % items.length);
  else if (e.key === 'r' || e.key === 'R') mount(current);
});
setActive((parseInt(new URLSearchParams(location.search).get('v'), 10) || 1) - 1);
requestAnimationFrame(() => requestAnimationFrame(() => picker.setAttribute('data-ready', '')));
