import { sp, esc, I } from './kit.js';
import { liquidLogo } from './logo.js';
import { mountConnect, getSettings, APP } from './connect.js';
import { isConnected } from './ai.js';
import { WELCOME } from './sites.js';

const $ = s => document.querySelector(s);
const wide = () => innerWidth > 860;
$('#word').innerHTML = sp.word(24);
liquidLogo($('canvas'), { at: () => wide() ? .25 : .5, y: () => wide() ? .12 : .55, scale: () => wide() ? .6 : .34 });

const progress = n => {
  $('.progress').style.setProperty('--p', n / 3);
  $('.progress').setAttribute('aria-valuenow', n);
};
const userScripts = async () => { try { await chrome.userScripts.getScripts(); return true; } catch { return false; } };
const card = (title, body) => { $('#card').innerHTML = `<div class="panel-card"><h2>${title}</h2><div class="box-in">${body}</div></div>`; };
const head = (bold, rest) => { $('h1').innerHTML = `<b>${bold}</b> ${rest}`; };

// Ends onboarding: this tab turns into the site the example is about, with Cotools open beside it.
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
    head(`${APP[agent]} is connected.`, 'One switch left, and Cotools can change pages.');
    card('Let Cotools change pages', `<ol class="steps"><li>Open Cotools’s settings in Chrome</li><li>Turn on “Allow User Scripts”</li><li>Come back here</li></ol>
      ${sp.button('Open settings', { kind: 'wide', attrs: 'data-settings' })}<p class="status" role="status"><span class="wait-dot"></span>Waiting for the switch…</p>`);
  },
  async done() {
    progress(3);
    const { name } = await getSettings();
    head(name ? `You’re set, ${esc(name)}.` : 'You’re set.', 'Pick something to try. The site opens with the prompt ready to send.');
    card('Try one', `<div class="asks">${WELCOME.map((w, i) => `<button type="button" class="press" data-try="${i}"><span class="mark">${w.icon}</span><span>${w.ask}</span>${I.right}</button>`).join('')}</div>
      <p class="status" role="status">Nothing changes on a page until you press Run.</p>`);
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
