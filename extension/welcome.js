import { sp, esc, ic, claudeMark, gptMark } from './brand.js';
import { liquidLogo } from './logo.js';
import { getSettings, saveSettings, APP } from './connect.js';
import { AGENTS, accountOf, builtinReady, nativeStatus, signIn } from './ai.js';
import { WELCOME } from './sites.js';

__ui.mount(document.body, { theme: { mode: 'dark' } });
const $ = s => document.querySelector(s);
const wide = () => innerWidth > 860;
$('#word').innerHTML = sp.word(24);
try {
  if (liquidLogo($('canvas'), { at: () => wide() ? .25 : .5, y: () => .12, scale: () => wide() ? .6 : .45 })) {
    $('#still').hidden = true;
  }
} catch { /* Keep the static mark if the shader cannot compile. */ }

const button = (label, attr, variant = 'primary') => `<button type="button" data-ui="button" data-variant="${variant}" data-wide data-${attr}>${label}</button>`;
const waiting = text => `<p data-ui="status" data-live role="status">${text}</p>`;
const change = '<button type="button" data-ui="button" data-variant="ghost" data-size="small" data-change>Change agent</button>';
const modelNames = { anthropic: 'Anthropic API', openai: 'OpenAI API', builtin: 'Chrome’s built-in model' };

function show(step, bold, rest, title, body) {
  const n = { connect: 1, allow: 2, done: 3 }[step];
  document.body.dataset.step = step;
  $('progress').value = n;
  $('h1').innerHTML = `<b>${esc(bold)}</b> ${rest}`;
  const choosing = document.activeElement?.hasAttribute('data-agent');
  $('#card').innerHTML = `<div data-ui="card">${title}${body}</div>`;
  if (choosing) $(`[data-agent="${agent}"]`)?.focus({ preventScroll: true });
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
  const pills = `<div data-ui="segmented" data-wide data-value="${agent}" aria-label="Your agent">
    <button value="claude" data-agent="claude">${claudeMark(15)}${APP.claude}</button>
    <button value="codex" data-agent="codex">${gptMark(15)}${APP.codex}</button>
  </div>`;
  function card(content) {
    show('connect', 'Change any website by asking.', 'Choose the agent you use on this computer.', pills,
      content + '<button type="button" data-ui="button" data-variant="ghost" data-size="small" data-models>Use an API key or Chrome’s built-in model for tools</button>');
  }
  if (login) card(waiting(`Finish signing in to ${app} in your browser.`) + button('Cancel', 'retry', 'ghost'));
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
    card(`<p data-ui="status" data-tone="ok" role="status">Signed in to ${app}</p>
      <p>In agent mode, ${app} can run commands, edit files and change pages without asking for approval.</p>
      ${button(`Continue with ${app}`, 'continue')}`);
  } else if (status?.provider === agent || login) {
    const command = agent === 'codex' ? 'codex login' : 'claude auth login';
    card(`<p role="status">${error ? esc(error.message) : `Sign in to ${app} to use your account in Tansy.`}</p>
      ${button(`Sign in to ${app}`, 'login')}
      <div data-ui="row" data-align="between">
        <span class="muted">Or run <code>${command}</code> in Terminal.</span>
        <button data-ui="button" data-size="small" data-retry>Check again</button>
      </div>`);
  } else {
    const message = error?.offline ? 'Chrome couldn’t reach the Tansy host.' : `Couldn’t detect ${app} on this computer.`;
    card(`<p role="status">${message}</p>
      <ol data-ui="steps"><li>Make sure ${app} is installed.</li><li>Run this in Terminal from the Tansy folder.</li></ol>
      <div data-ui="row">
        <pre data-ui="code" id="prompt" class="prompt" data-grow>pnpm run setup</pre>
        <button type="button" data-ui="button" data-icon="copy" data-square aria-label="Copy setup command" data-copy="#prompt"></button>
      </div>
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
      show(step, `${source} is ready.`, 'One switch lets Tansy run your changes on websites.',
        '<h2>Let Tansy change pages</h2>',
        `<ol data-ui="steps"><li>Open the extension’s settings in Chrome.</li><li>Turn on “Allow User Scripts”.</li><li>Come back here.</li></ol>
        ${button('Open settings', 'settings')}${waiting('Waiting for the switch…')}${change}`);
    } else {
      show(step, settings.name ? `You’re set, ${settings.name}.` : 'You’re set.', 'Choose an example to open the site with a prompt ready to send.',
        '<h2>Try one</h2>',
        `<div data-ui="list">${WELCOME.map((w, i) => `<button type="button" data-ui="item" data-try="${i}"><span data-part="tile">${w.icon}</span><div><b>${esc(w.ask)}</b></div>${ic('right')}</button>`).join('')}</div>
        ${button('Open Tansy', 'open')}
        <div data-ui="row" data-align="between"><span class="muted">${source}</span>${change}</div>`);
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
  if ('change' in data) return load(true);
  if ('continue' in data) return useAgent();
  if ('login' in data || 'retry' in data) return checkAgent(agent, { login: 'login' in data, selectedAccount: account });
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

$('#card').addEventListener('change', event => {
  if (event.target.matches('[data-ui=segmented]')) checkAgent(event.target.dataset.value);
});
$('#card').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.hasAttribute('data-copy')) return;
  if (button.dataset.agent) {
    // A click may arrive before the design system mounts the radio group.
    if (button.dataset.agent !== agent) checkAgent(button.dataset.agent);
    return;
  }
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
