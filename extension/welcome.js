import { sp, esc, ic, svg, claudeMark, gptMark, googleMark } from './brand.js';
import { liquidLogo } from './logo.js';
import { getSettings, saveSettings, APP } from './connect.js';
import { AGENTS, accountOf, nativeStatus, signIn } from './ai.js';
import { builtinStatus, prepareBuiltin } from './builtin.js';
import { WELCOME } from './sites.js';
import { HOST_VERSION } from './host-version.js';
import { buildInstaller, saveInstaller } from './installer.js';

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
const change = '<button type="button" data-ui="button" data-variant="ghost" data-size="small" data-change>Change model</button>';
const modelNames = { anthropic: 'Anthropic API', openai: 'OpenAI API', builtin: 'Gemini Nano' };
const GRID = '<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>';
const KEY = '<circle cx="7.5" cy="16.5" r="4.5"/><path d="M10.7 13.3 20 4M17 7l3 3M14.3 9.7l2.3 2.3"/>';
// A card heading with its mark, and one row per other way to start.
const lead = (mark, title, text) => `<div class="lead"><span class="mark">${mark}</span><div><h2>${title}</h2><p>${text}</p></div></div>`;
const way = (attr, mark, title, detail, soon) => `<button type="button" data-ui="item" data-${attr}${soon ? ' disabled' : ''}><span data-part="tile">${mark}</span><div><b>${title}</b><small>${detail}</small></div>${soon ? '<small>Soon</small>' : `<span data-part="reveal">${ic('right')}</span>`}</button>`;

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

let settings, agent, account, controller, timer, windowId, installer;
function reset() {
  controller?.abort();
  clearTimeout(timer);
  controller = new AbortController();
  return controller.signal;
}

async function start() {
  const signal = reset();
  const status = await builtinStatus();
  if (signal.aborted) return;
  // Gemini Nano is the free fallback: it runs on this computer, but its apps are simpler than an agent's.
  const nano = {
    available: ['Use Gemini Nano', 'Free and on this computer. Simpler results.'],
    downloadable: ['Download Gemini Nano', 'Free one-time download. Simpler results.'],
    downloading: ['Continue Gemini Nano download', 'Free and on this computer. Simpler results.'],
  }[status];
  show('connect', 'Make the browser yours.', 'Build a small app or try one that’s ready to use.',
    lead(`<span class="pair">${claudeMark(14)}${gptMark(14)}</span>`, 'Connect your agent',
      'Use Claude Code or Codex with the subscription you already have. Best results for apps and website changes.'),
    button('Connect Claude Code or Codex', 'connect') +
    '<p class="label">Other ways to start</p>' +
    `<div data-ui="list" data-variant="flat" class="ways">
      ${way('apps', svg(GRID, 18, 1.7), 'Browse apps and templates', 'Ready to use, no setup needed')}
      ${way('models', svg(KEY, 18, 1.7), 'Use an API key', 'Anthropic or OpenAI', true)}
      ${nano ? way('nano', googleMark(18), ...nano) : ''}
    </div>`);
}

async function useNano() {
  const signal = reset();
  show('connect', 'Getting Gemini Nano ready.', 'Keep this tab open while Chrome prepares the model.',
    '<h2>Gemini Nano</h2>', waiting('Starting…') + button('Cancel', 'change', 'ghost'));
  try {
    await prepareBuiltin(signal, part => {
      if (!signal.aborted) $('#card [role=status]').textContent = `Downloading… ${Math.round(part * 100)}%`;
    });
  } catch {
    if (signal.aborted) return;
    await start();
    $('#error').textContent = 'Chrome couldn’t start Gemini Nano. Check your connection and free disk space, then try again.';
    return;
  }
  if (signal.aborted) return;
  const saved = await getSettings();
  if (signal.aborted) return;
  const agent = AGENTS[saved.provider];
  const lastNative = agent ? { provider: agent, account: accountOf(saved), model: saved.model } : saved.lastNative;
  settings = { ...saved, provider: 'builtin', account: undefined, model: undefined, lastNative };
  await saveSettings(settings);
  if (!signal.aborted) await checkScripts(signal, true);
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
      content + button('Other ways to start', 'change', 'ghost'));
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
  const outdated = !!status && !(status.host >= HOST_VERSION);
  if (status?.provider === agent && status.signedIn && !outdated) {
    if (existing) return checkScripts(signal, true);
    card(`<p data-ui="status" data-tone="ok" role="status">Signed in to ${app}</p>
      <p>With full access, ${app} can run commands, edit files and change pages without asking for approval.</p>
      ${button(`Continue with ${app}`, 'continue')}`);
  } else if (!outdated && (status?.provider === agent || login)) {
    const command = agent === 'codex' ? 'codex login' : 'claude auth login';
    card(`<p role="status">${error ? esc(error.message) : `Sign in to ${app} to use your account in Tansy.`}</p>
      ${button(`Sign in to ${app}`, 'login')}
      <div data-ui="row" data-align="between">
        <span class="muted">Or run <code>${command}</code> in Terminal.</span>
        <button data-ui="button" data-size="small" data-retry>Check again</button>
      </div>`);
  } else {
    if (!navigator.platform.startsWith('Mac')) return card('<p role="status">The Tansy connector runs on macOS only for now.</p>');
    try { installer = await buildInstaller(); } catch (e) {
      if (!signal.aborted) card(`<p role="status">${esc(e.message)}</p>${button('Check again', 'retry')}`);
      return;
    }
    if (signal.aborted) return;
    const message = outdated ? 'Your Tansy connector is out of date.'
      : error?.offline ? `Tansy needs its connector to reach ${app}.` : `Couldn’t detect ${app} on this computer.`;
    card(`<p role="status">${message}</p>
      <ol data-ui="steps"><li>Install the ${app} command line tool if needed.</li><li>Download the connector to Downloads.</li><li>Paste the setup prompt into ${app} or run the command in Terminal.</li></ol>
      ${button(outdated ? 'Download update' : 'Download connector', 'download')}
      <button type="button" data-ui="button" data-wide data-copy="${esc(installer.prompt)}">Copy setup prompt for ${app}</button>
      <div data-ui="row">
        <pre data-ui="code" id="prompt" class="prompt" data-grow>sh ~/Downloads/${installer.name}</pre>
        <button type="button" data-ui="button" data-icon="copy" data-square aria-label="Copy install command" data-copy="#prompt"></button>
      </div>
      <p class="muted">If needed, the installer downloads a private copy of Node.js for Tansy.</p>
      ${button('Check again', 'retry', 'ghost')}`);
    waitForConnector(signal);
  }
}

// Ask quietly until the connector answers, so the card does not flicker while the user is in Terminal.
function waitForConnector(signal) {
  timer = setTimeout(async () => {
    const status = await nativeStatus(agent, account, signal).catch(() => null);
    if (signal.aborted) return;
    if (status?.host >= HOST_VERSION) checkAgent(agent, { selectedAccount: account });
    else waitForConnector(signal);
  }, 2000);
}

async function checkScripts(signal, refresh = false) {
  let allowed = false;
  try { await chrome.userScripts.getScripts(); allowed = true; } catch { /* The switch is off. */ }
  if (signal.aborted) return;
  const step = allowed ? 'done' : 'allow';
  const source = modelNames[settings.provider] || APP[agent];
  if (refresh || document.body.dataset.step !== step) {
    if (settings.provider === 'builtin') {
      show(step, 'Gemini Nano is ready.', 'Start with a small app. You can review it before it runs.',
        '<h2>Try a first prompt</h2>',
        `<div data-ui="list"><button type="button" data-ui="item" data-example><span data-part="tile">${ic('clock')}</span><b>Build a five-minute timer in the side panel</b>${ic('right')}</button></div>
        ${button('Open Tansy', 'open')}
        ${allowed ? '' : '<p>To change websites too, turn on “Allow User Scripts” in Chrome.</p>' + button('Open extension settings', 'settings', 'secondary')}
        ${button('Connect Claude Code or Codex', 'connect', 'ghost')}`);
    } else if (!allowed) {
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
  if (!allowed) timer = setTimeout(() => checkScripts(signal), 1000);
}

async function load(force = false) {
  const signal = reset();
  const saved = await getSettings();
  if (signal.aborted) return;
  settings = saved;
  const selected = AGENTS[saved.provider] || 'claude';
  if (!force && modelNames[saved.provider]) {
    const valid = saved.provider === 'builtin' ? await builtinStatus() === 'available'
      : saved.apiKey && (saved.provider === 'anthropic' || saved.apiModel || saved.model);
    if (signal.aborted) return;
    if (valid) return checkScripts(signal, true);
  }
  const existing = !force && !!saved.native && !!AGENTS[saved.provider];
  if (!force && !existing) return start();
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
  if ('change' in data) return start();
  if ('connect' in data) return load(true);
  if ('nano' in data) return useNano();
  if ('download' in data) return saveInstaller(installer);
  if ('continue' in data) return useAgent();
  if ('login' in data || 'retry' in data) return checkAgent(agent, { login: 'login' in data, selectedAccount: account });
  if ('settings' in data) return chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
  if (['apps', 'models', 'try', 'open', 'example'].some(key => key in data)) {
    await chrome.sidePanel.open({ windowId });
    if ('apps' in data) await chrome.storage.session.set({ openApps: true, handoffWindow: windowId });
    if ('models' in data) await chrome.storage.session.set({ openSettings: true, handoffWindow: windowId });
    if ('example' in data || ('open' in data && settings.provider === 'builtin')) {
      const firstPrompt = 'example' in data ? button.querySelector('b').textContent : '';
      await chrome.storage.session.set({ firstPrompt, handoffWindow: windowId, firstMode: 'tool' });
    }
    if ('try' in data) {
      const { ask, url } = WELCOME[data.try];
      await chrome.storage.session.set({ firstPrompt: ask, handoffWindow: windowId, firstMode: modelNames[settings.provider] ? 'tool' : 'agent' });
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
  if (location.hash === '#nano') await start();
  else await load(location.hash === '#connect');
}).catch(error => { $('#error').textContent = error.message; });
