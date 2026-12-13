// Hidden page for background tools, syntax checks and optional folder sync.
import { openFrame, closeFrame, hasFrame } from './frames.js';
import { complete } from './ai.js';

let checker, ready, seq = 0, poll;
const pending = new Map();

addEventListener('message', ({ source, data }) => {
  if (!checker || source !== checker.contentWindow || !data) return;
  if (data.type === 'ready') {
    ready = true;
    for (const request of pending.values()) request.send();
  }
  if (data.type === 'checked') pending.get(data.seq)?.finish(data.error);
});

function check(code) {
  if (!checker) {
    checker = document.createElement('iframe');
    checker.src = 'sandbox.html';
    document.body.append(checker);
  }
  const id = ++seq;
  return new Promise(resolve => {
    const send = () => checker.contentWindow.postMessage({ type: 'check', seq: id, code }, '*');
    const finish = error => {
      clearTimeout(timeout);
      pending.delete(id);
      resolve({ error });
    };
    const timeout = setTimeout(() => {
      checker.remove();
      checker = null;
      ready = false;
      for (const request of pending.values()) request.finish('The sandbox did not answer.');
    }, 5000);
    pending.set(id, { send, finish });
    if (ready) send();
  });
}

async function handle(m) {
  switch (m.op) {
    case 'check': return check(m.code);
    case 'ai': return { text: await complete(m.settings, m.system, m.messages) };
    case 'open': return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        closeFrame(m.id);
        reject(new Error('The background tool did not load.'));
      }, 5000);
      openFrame(document.getElementById('frames'), m.id, m.token, m.tool, () => {
        clearTimeout(timeout);
        resolve(true);
      });
    });
    case 'close': closeFrame(m.id); break;
    case 'has': return hasFrame(m.id);
    case 'poll':
      clearInterval(poll);
      if (m.enabled) poll = setInterval(() => chrome.runtime.sendMessage({ type: 'bridge-tick' }).catch(() => {}), 2000);
      break;
    default: throw new Error('Unknown offscreen operation');
  }
  return true;
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.to !== 'offscreen' || sender.id !== chrome.runtime.id) return;
  handle(m).then(reply, e => reply({ error: e.message }));
  return true;
});
