import { sp } from './kit.js';
import { bridgeUrl } from './ai.js';

export const APP = { claude: 'Claude Code', codex: 'Codex' };
export const getSettings = async () => (await chrome.storage.local.get('settings')).settings || {};
export const saveSettings = settings => chrome.storage.local.set({ settings });

// Keep the code stable if the panel re-renders while the user is in Terminal.
async function pairingCode() {
  const { pairing } = await chrome.storage.session.get('pairing');
  if (pairing) return pairing;
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const code = [...crypto.getRandomValues(new Uint32Array(8))].map(n => letters[n % letters.length]).join('').replace(/^.{4}/, '$&-');
  await chrome.storage.session.set({ pairing: code });
  return code;
}

export async function copyText(button, text) {
  try { await navigator.clipboard.writeText(text); } catch { return false; }
  button.classList.add('copied');
  clearTimeout(button.timer);
  button.timer = setTimeout(() => button.classList.remove('copied'), 1500);
  return true;
}

// Only local HTML file sync needs a pairing code. Keep the agent and model intact.
export function mountConnect(box, { onCopy = () => {} } = {}) {
  box.innerHTML = `<div class="panel-card"><div class="box-in">
    <ol class="steps"><li>Open Terminal in the Cotools folder.</li><li>Run this command with this panel open.</li></ol>
    ${sp.prompt('')}${sp.copyButton('Copy command')}
    <p class="status" role="status">Syncs HTML files from the tools folder on this computer.</p></div></div>`;
  const card = box.firstElementChild;
  const copy = card.querySelector('[data-copy]'), status = card.querySelector('.status');
  copy.disabled = true;
  let timer;
  const controller = new AbortController();
  const dispose = () => {
    clearTimeout(timer);
    controller.abort();
  };
  const failed = () => { status.textContent = 'Couldn’t connect. Reopen folder sync and try again.'; };
  async function start() {
    const code = await pairingCode();
    if (!card.isConnected || controller.signal.aborted) return;
    const command = `node bridge/cotools.mjs connect ${code}`;
    card.querySelector('.prompt').textContent = command;
    copy.disabled = false;
    const waiting = () => { status.innerHTML = '<span class="wait-dot"></span>Waiting for the folder…'; onCopy(); };
    card.oncopy = waiting;
    copy.onclick = async () => {
      if (await copyText(copy, command)) waiting();
      else status.textContent = 'Select the command above and copy it manually.';
    };

    const url = bridgeUrl(await getSettings());
    async function ask() {
      if (!card.isConnected || controller.signal.aborted) return;
      const response = await fetch(url + '/pair', {
        method: 'POST', body: JSON.stringify({ code }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]),
      }).then(r => r.ok && r.json()).catch(() => null);
      if (!card.isConnected || controller.signal.aborted) return;
      if (!response?.token) {
        timer = setTimeout(() => ask().catch(failed), 1000);
        return;
      }
      const settings = await getSettings();
      if (!card.isConnected || controller.signal.aborted || bridgeUrl(settings) !== url) return;
      await saveSettings({ ...settings, bridgeToken: response.token, name: settings.name || response.name, pairedAt: Date.now() });
      await chrome.storage.session.remove('pairing');
      status.textContent = 'Folder connected.';
      chrome.runtime.sendMessage({ type: 'pair' }).catch(() => {});
    }
    await ask();
  }
  start().catch(failed);
  return dispose;
}
