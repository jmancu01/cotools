import { sp, esc, I, claudeMark, gptMark } from './kit.js';
import { liquidLogo } from './logo.js';
import { getSettings, saveSettings, APP, copyText } from './connect.js';
import { AGENTS, accountOf, builtinReady, nativeStatus, signIn } from './ai.js';
import { WELCOME } from './sites.js';

const $ = s => document.querySelector(s);
const wide = () => innerWidth > 860;
$('#word').innerHTML = sp.word(24);
try {
  if (liquidLogo($('canvas'), { at: () => wide() ? .25 : .5, y: () => .12, scale: () => wide() ? .6 : .45 })) {
    $('#still').hidden = true;
  }
} catch { /* Keep the static mark if the shader cannot compile. */ }

const button = (label, attr, kind = 'wide') => sp.button(label, { kind, attrs: 'data-' + attr });
const waiting = text => `<p class="status" role="status"><span class="wait-dot"></span>${text}</p>`;
const change = '<button type="button" class="link" data-change>Change agent</button>';
const modelNames = { anthropic: 'Anthropic API', openai: 'OpenAI API', builtin: 'Chrome’s built-in model' };

function show(step, bold, rest, title, body) {
  const n = { connect: 1, allow: 2, done: 3 }[step];
  document.body.dataset.step = step;
  $('.progress').style.setProperty('--p', n / 3);
  $('.progress').setAttribute('aria-valuenow', n);
  $('h1').innerHTML = `<b>${esc(bold)}</b> ${rest}`;
  $('#card').innerHTML = `<div class="panel-card">${title}<div class="box-in">${body}</div></div>`;
  $('#error').textContent = '';
}

let settings, agent, account, controller, timer, windowId;
function reset() {
  controller?.abort();
  clearTimeout(timer);
  controller = new AbortController();
  return controller.signal;
}

// Keep only one check or sign-in alive. The user may switch agents while a CLI is starting.
async function checkAgent(selected, { existing = false, login = false, selectedAccount = selected } = {}) {
  const signal = reset();
  agent = selected;
  account = selectedAccount;
  const app = APP[agent];
  const pills = sp.pills([['claude', APP.claude, claudeMark(15)], ['codex', APP.codex, gptMark(15)]], agent, 'data-agent');
  function card(content) {
    show('connect', 'Change any website by asking.', 'Choose the agent you use on this computer.', pills,
      content + '<button type="button" class="link" data-models>Use an API key or Chrome’s built-in model for tools</button>');
  }
  if (login) card(waiting(`Finish signing in to ${app} in your browser.`) + button('Cancel', 'retry', 'quiet'));
  else if (!existing) card(waiting(`Checking ${app}…`));
  else timer = setTimeout(() => card(waiting(`Checking ${app}…`)), 600);
  let status, error;
  try {
    if (login) {
      const id = await signIn(settings, agent, account, signal);
      if (signal.aborted) return;
      account = id;
    }
    if (signal.aborted) return;
    status = await nativeStatus(agent, account, signal);
  } catch (e) { error = e; }
  if (signal.aborted) return;
  clearTimeout(timer);
  if (status?.provider === agent && status.signedIn) {
    if (existing) return checkScripts(signal, true);
    card(`<p class="ready" role="status">${I.check} Signed in to ${app}</p>
      <p>In agent mode, ${app} can run commands, edit files and change pages without asking for approval.</p>
      ${button(`Continue with ${app}`, 'continue')}`);
  } else if (status?.provider === agent || login) {
    const command = agent === 'codex' ? 'codex login' : 'claude auth login';
    card(`<p role="status">${error ? esc(error.message) : `Sign in to ${app} to use your account in Cotools.`}</p>
      ${button(`Sign in to ${app}`, 'login')}
      <p class="hint">You can also run <code>${command}</code> in Terminal, then <button class="link" data-retry>check again</button>.</p>`);
  } else {
    const message = error?.offline ? 'Chrome couldn’t reach the Cotools host.' : `Couldn’t detect ${app} on this computer.`;
    card(`<p role="status">${message}</p>
      <ol class="steps"><li>Make sure ${app} is installed.</li><li>Run this in Terminal from the Cotools folder.</li></ol>
      <div class="command">${sp.prompt('npm run setup')}<button type="button" aria-label="Copy setup command" data-copy>${I.copy}</button></div>
      ${button('Check again', 'retry')}`);
  }
}

async function checkScripts(signal, refresh = false) {
  let allowed = false;
  try { await chrome.userScripts.getScripts(); allowed = true; } catch { /* The switch is off. */ }
  if (signal.aborted) return;
  const step = allowed ? 'done' : 'allow';
  const source = modelNames[settings.provider] || APP[agent];
  if (refresh || document.body.dataset.step !== step) {
    if (!allowed) {
      show(step, `${source} is ready.`, 'One switch lets Cotools run your changes on websites.',
        '<h2>Let Cotools change pages</h2>',
        `<ol class="steps"><li>Open the extension’s settings in Chrome.</li><li>Turn on “Allow User Scripts”.</li><li>Come back here.</li></ol>
        ${button('Open settings', 'settings')}${waiting('Waiting for the switch…')}${change}`);
    } else {
      show(step, settings.name ? `You’re set, ${settings.name}.` : 'You’re set.', 'Choose an example to open the site with a prompt ready to send.',
        '<h2>Try one</h2>',
        `<div class="asks">${WELCOME.map((w, i) => `<button type="button" class="press" data-try="${i}"><span class="mark">${w.icon}</span><span>${esc(w.ask)}</span>${I.right}</button>`).join('')}</div>
        ${button('Open Cotools', 'open')}
        <div class="selection"><span>${source}</span>${change}</div>`);
    }
  }
  timer = setTimeout(() => checkScripts(signal), 1000);
}

async function load(force = false) {
  const signal = reset();
  const saved = await getSettings();
  if (signal.aborted) return;
  settings = saved;
  const selected = AGENTS[saved.provider] || 'claude';
  if (!force && modelNames[saved.provider]) {
    const valid = saved.provider === 'builtin' ? await builtinReady()
      : saved.apiKey && (saved.provider === 'anthropic' || saved.apiModel || saved.model);
    if (signal.aborted) return;
    if (valid) return checkScripts(signal, true);
  }
  const existing = !force && !!saved.native && !!AGENTS[saved.provider];
  await checkAgent(selected, { existing, selectedAccount: existing ? accountOf(saved) : selected });
}

async function useAgent() {
  const signal = reset();
  const saved = await getSettings();
  if (signal.aborted) return;
  const provider = agent === 'claude' ? 'claude-code' : 'codex';
  settings = { ...saved, native: true, provider, account, model: saved.provider === provider ? saved.model : undefined };
  await saveSettings(settings);
  // An unchanged selection does not fire storage.onChanged.
  if (!signal.aborted) await checkScripts(signal);
}

// Chrome needs the user gesture to open the panel. Hand off only after it opens,
// so a failed open cannot leave a stale prompt for a later session.
async function handleClick(button) {
  const data = button.dataset;
  if (data.agent) return checkAgent(data.agent);
  if ('change' in data) return load(true);
  if ('continue' in data) return useAgent();
  if ('login' in data || 'retry' in data) return checkAgent(agent, { login: 'login' in data, selectedAccount: account });
  if ('copy' in data) {
    if (!await copyText(button, $('.prompt').textContent)) throw new Error('Select the command and copy it manually.');
    return;
  }
  if ('settings' in data) return chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
  if ('models' in data || 'try' in data || 'open' in data) {
    await chrome.sidePanel.open({ windowId });
    if ('models' in data) await chrome.storage.session.set({ openSettings: true, handoffWindow: windowId });
    if ('try' in data) {
      const { ask, url, mode } = WELCOME[data.try];
      await chrome.storage.session.set({ firstPrompt: ask, handoffWindow: windowId, firstMode: modelNames[settings.provider] ? 'tool' : mode || 'agent' });
      location.assign(url);
    }
  }
}

$('#card').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  button.disabled = true;
  $('#error').textContent = '';
  handleClick(button).catch(error => { $('#error').textContent = error.message; })
    .finally(() => { button.disabled = false; });
});
window.addEventListener('pagehide', reset);
chrome.windows.getCurrent().then(async window => {
  windowId = window.id;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) load();
  });
  await load(location.hash === '#connect');
}).catch(error => { $('#error').textContent = error.message; });
