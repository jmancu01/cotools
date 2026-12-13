// Hidden page that hosts background tools, checks syntax, and polls the CLI bridge.
import { openFrame, closeFrame, hasFrame } from './frames.js';
import { complete } from './ai.js';

const checker = document.createElement('iframe');
const ready = new Promise(resolve => addEventListener('message', ({ source, data }) => {
  if (source === checker.contentWindow && data.type === 'ready') resolve();
}));
checker.src = 'sandbox.html';
document.body.append(checker);

let seq = 0;
async function check(code) {
  await ready;
  const id = ++seq;
  return new Promise(resolve => {
    const on = ({ source, data }) => {
      if (source !== checker.contentWindow || data.type !== 'checked' || data.seq !== id) return;
      removeEventListener('message', on);
      resolve(data.error);
    };
    addEventListener('message', on);
    checker.contentWindow.postMessage({ type: 'check', seq: id, code }, '*');
  });
}

chrome.runtime.onMessage.addListener((m, _, reply) => {
  if (m.to !== 'offscreen') return;
  if (m.op === 'check') { check(m.code).then(error => reply({ error })); return true; }
  if (m.op === 'ai') { complete(m.settings, m.system, m.messages).then(text => reply({ text }), e => reply({ error: e.message })); return true; }
  if (m.op === 'open') openFrame(document.getElementById('frames'), m.id, m.token, m.tool);
  if (m.op === 'close') closeFrame(m.id);
  if (m.op === 'has') return reply(hasFrame(m.id));
  reply(true);
});

setInterval(() => chrome.runtime.sendMessage({ type: 'bridge-tick' }).catch(() => {}), 2000);
