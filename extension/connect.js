// The "copy one prompt" card, shared by the welcome page and the side panel.
import { sp, I, claudeMark, gptMark, esc } from './kit.js';
import { bridgeUrl } from './ai.js';

export const APP = { claude: 'Claude Code', codex: 'Codex' };
const PROVIDER = { claude: 'claude-code', codex: 'codex' };
export const getSettings = async () => (await chrome.storage.local.get('settings')).settings || {};
export const saveSettings = settings => chrome.storage.local.set({ settings });

// One code per browser session, so the welcome page and the side panel show the same one.
async function pairingCode() {
  const { pairing } = await chrome.storage.session.get('pairing');
  if (pairing) return pairing;
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const code = [...crypto.getRandomValues(new Uint32Array(8))].map(n => letters[n % letters.length]).join('').replace(/^.{4}/, '$&-');
  await chrome.storage.session.set({ pairing: code });
  return code;
}

async function promptFor(agent) {
  const { bridge } = await fetch('local.json').then(r => r.json()).catch(() => ({}));
  const run = `${bridge ? `node "${bridge}"` : 'node bridge/splodge.mjs'} connect ${await pairingCode()} --agent ${agent}`;
  return `Connect yourself to the Splodge extension in my Chrome. ${bridge ? 'Run' : 'In the Splodge folder, run'} \`${run}\` and tell me when it says Connected. It leaves a small local bridge running on this computer.`;
}

export async function copyText(button, text) {
  try { await navigator.clipboard.writeText(text); } catch { return false; }
  button.classList.add('copied');
  clearTimeout(button.timer);
  button.timer = setTimeout(() => button.classList.remove('copied'), 1500);
  return true;
}

export async function mountConnect(box, { onCopy = () => {} } = {}) {
  let agent = (await getSettings()).provider === 'codex' ? 'codex' : 'claude';
  let prompt = await promptFor(agent);
  box.innerHTML = `<div class="panel-card">${sp.pills([['claude', APP.claude, claudeMark(15)], ['codex', APP.codex, gptMark(15)]], agent, 'data-agent')}
    <div class="box-in"><ol class="steps"><li>Copy the prompt</li><li><span>Paste it into <span data-app>${APP[agent]}</span></span></li><li>Come back here, it connects by itself</li></ol>
    ${sp.prompt(esc(prompt))}${sp.copyButton('Copy prompt')}
    <p class="status" role="status">Uses the plan you already pay for. No API key.</p></div></div>`;
  const $ = s => box.querySelector(s);
  const waiting = () => { $('.status').innerHTML = '<span class="wait-dot"></span>Waiting for your agent…'; onCopy(); };
  box.onclick = async e => {
    const pill = e.target.closest('[data-agent]'), copy = e.target.closest('[data-copy]');
    if (pill) {
      agent = pill.dataset.agent;
      prompt = await promptFor(agent);
      box.querySelectorAll('[data-agent]').forEach(b => b.setAttribute('aria-pressed', b === pill));
      $('[data-app]').textContent = APP[agent];
      $('.prompt').textContent = prompt;
    }
    if (copy) await copyText(copy, prompt) ? waiting() : $('.status').textContent = 'Couldn’t copy. Select the prompt and copy it yourself.';
  };
  box.oncopy = waiting; // copied by hand

  const ask = async () => {
    if (!box.isConnected) { clearInterval(timer); document.removeEventListener('visibilitychange', ask); return; }
    const settings = await getSettings();
    const r = await fetch(bridgeUrl(settings) + '/pair', { method: 'POST', body: JSON.stringify({ code: await pairingCode() }) })
      .then(r => r.json()).catch(() => null);
    if (!r?.token) return;
    await chrome.storage.session.remove('pairing');
    // Everything that shows this state listens for the settings change.
    await saveSettings({ ...settings, bridgeToken: r.token, provider: PROVIDER[r.agent], account: r.agent, model: undefined, name: r.name, pairedAt: Date.now() });
    chrome.runtime.sendMessage({ type: 'pair' }).catch(() => {});
  };
  const timer = setInterval(ask, 1000);
  document.addEventListener('visibilitychange', ask);
}
