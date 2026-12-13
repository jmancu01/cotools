import { sp, esc, ic } from './brand.js';
import { liquidLogo } from './logo.js';
import { mountConnect, getSettings, APP } from './connect.js';
import { isConnected } from './ai.js';
import { WELCOME } from './sites.js';

__ui.mount(document.body, { theme: { mode: 'dark' } });
const $ = s => document.querySelector(s);
const wide = () => innerWidth > 860;
$('#word').innerHTML = sp.word(24);
liquidLogo($('canvas'), { at: () => wide() ? .25 : .5, y: () => wide() ? .12 : .55, scale: () => wide() ? .6 : .34 });

const userScripts = async () => { try { await chrome.userScripts.getScripts(); return true; } catch { return false; } };
const card = (title, body) => { $('#card').innerHTML = `<div data-ui="card"><h2>${title}</h2>${body}</div>`; };
const head = (bold, rest) => { $('h1').innerHTML = `<b>${bold}</b> ${rest}`; };
const progress = n => { $('progress').value = n; };

// Ends onboarding: this tab turns into the site the example is about, with Splodge open beside it.
let leaving = false;
function finish(url = WELCOME[0].url) {
  if (leaving) return;
  leaving = true;
  location.assign(url);
}
const panelOpen = async () => (await chrome.runtime.getContexts({})).some(c => c.documentUrl?.includes('/panel.html') && [windowId, -1].includes(c.windowId));

const STEPS = {
  async connect() {
    progress(1);
    head('Change any website by asking.', 'Connect Claude or ChatGPT with one prompt.');
    await mountConnect($('#card'));
  },
  async allow() {
    progress(2);
    const agent = (await getSettings()).provider === 'codex' ? 'codex' : 'claude';
    head(`${APP[agent]} is connected.`, 'One switch left, and Splodge can change pages.');
    card('Let Splodge change pages', `<ol data-ui="steps"><li>Open Splodge’s settings in Chrome</li><li>Turn on “Allow User Scripts”</li><li>Come back here</li></ol>
      <button data-ui="button" data-variant="primary" data-wide data-settings>Open settings</button><p data-ui="status" data-live role="status">Waiting for the switch…</p>`);
  },
  async done() {
    progress(3);
    const { name } = await getSettings();
    head(name ? `You’re set, ${esc(name)}.` : 'You’re set.', 'Pick something to try. The site opens with the prompt ready to send.');
    card('Try one', `<div data-ui="list">${WELCOME.map((w, i) => `<button data-ui="item" data-try="${i}"><span data-part="tile">${w.icon}</span><div><b>${w.ask}</b></div>${ic('right')}</button>`).join('')}</div>
      <p data-ui="status" role="status">Nothing changes on a page until you press Run.</p>`);
  }
};

let step, checking = false;
async function check() {
  if (checking) return;
  checking = true;
  const next = !isConnected(await getSettings()) ? 'connect' : !await userScripts() ? 'allow' : 'done';
  if (next !== step) { step = next; document.body.dataset.step = next; await STEPS[next](); }
  checking = false;
  if (step === 'done' && !document.hidden && await panelOpen()) setTimeout(() => finish(), 700);
}
$('#card').addEventListener('click', async e => {
  if (e.target.closest('[data-settings]')) chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
  const button = e.target.closest('[data-try]');
  if (!button) return;
  const { ask, url } = WELCOME[button.dataset.try];
  chrome.storage.session.set({ firstPrompt: ask });
  // Must be called straight from the click, so use the window id we already have.
  await chrome.sidePanel.open({ windowId }).catch(() => {});
  finish(url);
});
let windowId;
chrome.windows.getCurrent().then(w => { windowId = w.id; });
chrome.storage.onChanged.addListener(check);
setInterval(check, 1000);
check();
