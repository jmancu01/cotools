// End-to-end test.  node test/e2e.mjs         (no AI calls)
//                   REAL=1 node test/e2e.mjs  (the chat uses your real Claude Code instead of test/fake-agent.mjs)
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from './chrome.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'ts-shots-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-cli-'));
let failed = 0;
const check = async (name, fn) => {
  try { await fn(); console.log('  ok  ', name); }
  catch (e) { failed++; console.log('  FAIL', name, '—', e.message.split('\n')[0]); }
};
const expect = (value, message) => { if (!value) throw new Error(message); };

const site = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(`<!doctype html><title>Test shop</title><body style="font:16px system-ui;padding:30px">
    <h1>Test shop</h1><p id="price">Price: 250 dollars</p><div id="ad" style="background:#fc0;padding:20px">BUY NOW ad</div>
    <img id="img" width="80" height="80" style="background:red" src="data:image/gif;base64,R0lGODlhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs=">
    <p>Some words to read on this page for counting purposes.</p><a href="/a">first link</a> <a href="/b">second link</a></body>`);
});
await new Promise(r => site.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${site.address().port}/`;

// A free port, so two runs at once don't meet.
const PORT = await new Promise(r => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(String(port))); }); });
const seen = path.join(work, 'prompt.txt');
const env = { ...process.env, TOOLSMITH_PORT: PORT, TOOLSMITH_TOKEN_FILE: path.join(work, 'token'), TOOLSMITH_FAKE_LOG: seen };
if (!process.env.REAL) {
  fs.mkdirSync(path.join(work, 'bin'));
  fs.symlinkSync(path.join(root, 'test/fake-agent.mjs'), path.join(work, 'bin/claude'));
  env.PATH = `${path.join(work, 'bin')}:${env.PATH}`;
}
const cli = (...args) => new Promise(resolve => {
  const c = spawn(process.execPath, [path.join(root, 'bridge/cotools.mjs'), ...args], { env });
  let s = ''; for (const o of [c.stdout, c.stderr]) o.on('data', d => { s += d; });
  c.on('close', code => resolve({ code, out: s }));
});
const startBridge = () => spawn(process.execPath, [path.join(root, 'bridge/cotools.mjs'), 'serve', path.join(work, 'tools')], { env, stdio: 'ignore' });
let bridge = startBridge();
await sleep(700);

const chrome = await launch(path.join(root, 'extension'));
const page = await chrome.open(SITE);
const welcome = await chrome.open(`chrome-extension://${chrome.extensionId}/welcome.html`);
const siteTab = await welcome.ev(`chrome.tabs.query({}).then(t => t.find(t => t.url === ${JSON.stringify(SITE)}).id)`);
const panel = await chrome.open(`chrome-extension://${chrome.extensionId}/panel.html?tab=${siteTab}`);

const send = msg => panel.ev(`chrome.runtime.sendMessage(${JSON.stringify(msg)}).then(r => { if (!r.ok) throw new Error(r.error); return r.result; })`);
const logs = id => panel.ev(`chrome.storage.session.get('logs').then(s => (s.logs || []).filter(l => l.id === ${JSON.stringify(id)}).map(l => l.level + ': ' + l.message))`);
const waitLog = async (id, text, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const all = await logs(id);
    if (all.some(l => l.includes(text))) return all;
    await sleep(150);
  }
  throw new Error(`no log "${text}" from ${id}; got ${JSON.stringify(await logs(id))}`);
};
const card = (id, expr) => `(() => { const c = document.getElementById('toolsmith-dock')?.shadowRoot.querySelector('[data-tool="${id}"]')?.shadowRoot; return c && (${expr}); })()`;
const tool = (meta, body, markup = '') => `<!-- toolsmith ${JSON.stringify(meta)} -->\n${markup}\n<script>\n${body}\n</script>`;
const install = async (id, html, approve = true) => {
  await send({ type: 'save', id, html });
  let r = await send({ type: 'run', id });
  if (r.needsApproval && approve) { await send({ type: 'approve', id, capabilities: r.needsApproval }); r = await send({ type: 'run', id }); }
  return r;
};
const template = async file => fs.readFileSync(path.join(root, 'extension/templates', file), 'utf8');
const frameTarget = async selector => {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    const { targetInfos } = await chrome.cdp('Target.getTargets', { filter: [{}] });
    for (const t of targetInfos.filter(t => t.type === 'iframe' && t.url.endsWith('/sandbox.html'))) {
      const frame = await chrome.attach(t.targetId);
      if (await frame.ev(`!!document.querySelector('${selector}')`)) return frame;
    }
    await sleep(150);
  }
  throw new Error('sandbox frame not found');
};

console.log('Setup');
await check('extension loads, user scripts available', async () => expect((await send({ type: 'status' })).userScripts, 'userScripts off'));

console.log('Connecting');
await welcome.ev(`chrome.storage.local.set({ settings: { bridgePort: '${PORT}' } })`);
const code = async tab => (await tab.ev(`document.querySelector('[data-reconnect]')?.click()`), await tab.until(`document.querySelector('.prompt')?.textContent`)).match(/connect ([A-Z0-9]{4}-[A-Z0-9]{4})/)[1];
await check('welcome page and side panel show the same one-time code', async () => expect(await code(welcome) === await code(panel), 'codes differ'));
await check('a wrong code does not pair', async () => {
  const r = await panel.ev(`fetch('http://127.0.0.1:${PORT}/pair', { method: 'POST', body: JSON.stringify({ code: 'AAAA-AAAA' }) }).then(r => r.json())`);
  expect(!r.token, 'got a token');
});
await check('the command from the prompt connects both', async () => {
  const r = await cli('connect', await code(panel), '--agent', 'claude');
  expect(r.code === 0 && r.out.includes('Connected'), r.out);
  await panel.until(`document.querySelector('#ask') && document.querySelector('.model').textContent.length > 0`);
});
await check('with the panel open, onboarding ends on YouTube', async () => {
  await chrome.cdp('Target.activateTarget', { targetId: welcome.targetId });
  await welcome.until(`location.host.endsWith('youtube.com')`);
  await chrome.cdp('Target.activateTarget', { targetId: panel.targetId });
});
await check('the first run has a prompt ready to send', async () => {
  await panel.until(`document.querySelector('#msg').value.startsWith('Hide the ads') && !document.querySelector('#send').disabled && !!document.querySelector('.hint')`);
});
await check('turning "Allow User Scripts" off is noticed, and turning it back on too', async () => {
  const settings = await chrome.open('chrome://extensions');
  const allow = on => settings.ev(`chrome.developerPrivate.updateExtensionConfiguration({ extensionId: '${chrome.extensionId}', userScriptsAccess: ${on} })`);
  await allow(false);
  await chrome.cdp('Page.navigate', { url: `chrome-extension://${chrome.extensionId}/welcome.html` }, welcome.sessionId);
  await welcome.until(`document.body.dataset.step === 'allow'`);
  await panel.ev('location.reload()');
  await panel.until(`document.querySelector('#warn')?.hidden === false`);
  await allow(true);
  await chrome.cdp('Target.activateTarget', { targetId: welcome.targetId });
  await welcome.until(`location.host.endsWith('youtube.com')`);
  await panel.until(`document.querySelector('#warn').hidden && document.querySelector('[data-use-page]')`);
  await chrome.cdp('Target.closeTarget', { targetId: settings.targetId });
  await chrome.cdp('Target.closeTarget', { targetId: welcome.targetId });
});

const type = text => panel.ev(`(() => { const t = document.querySelector('#msg'); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); t.form.requestSubmit(); })()`);
const idle = (ms = 8000) => panel.until(`!document.querySelector('[data-stop]:not([hidden])') && !!document.querySelector('.acts, .err')`, ms);
const inBlock = expr => `(() => { const all = document.querySelectorAll('#messages [data-tool-block]'), b = all[all.length - 1]?.shadowRoot; return b && (${expr}); })()`;
const runButton = `b.querySelector('[data-act=run]')`;
const clickIn = selector => panel.ev(`document.querySelector(${JSON.stringify(selector)}).click()`);
if (!process.env.REAL) {
  console.log('Chat');
  await check('a question gets an answer, safely rendered', async () => {
    await type('What is this page?');
    await idle();
    expect(await panel.ev(`document.querySelector('.say strong').textContent === 'Test shop' && !document.querySelector('.say img')`), 'bad markdown');
  });
  await check('the agent was shown the page', async () => {
    const sent = fs.readFileSync(seen, 'utf8');
    expect(sent.includes('div#ad') && sent.includes('Price: 250 dollars') && sent.includes('What is this page?'), sent.slice(0, 300));
  });
  await check('Stop ends a reply and keeps what was written', async () => {
    await type('Answer slowly');
    await panel.until(`document.querySelector('#live .say')?.textContent.includes('three')`);
    await clickIn('[data-stop]');
    await idle();
    expect((await panel.ev(`document.querySelector('.log').textContent`)).includes('You stopped this reply'), 'not stopped');
  });
  await check('asking for a change makes a tool, and Run applies it', async () => {
    await clickIn('[data-new]');
    await type('Hide the ad');
    await idle();
    expect(await page.ev(`getComputedStyle(ad).display !== 'none'`), 'applied before Run');
    await panel.ev(inBlock(`(${runButton}.click(), true)`));
    await page.until(`getComputedStyle(ad).display === 'none'`);
    await panel.until(inBlock(`${runButton}.textContent === 'Stop'`));
  });
  await panel.shot(path.join(shots, 'chat-claude.png'));
  await check('a follow-up updates the same tool on the open page', async () => {
    await type('Also hide the price');
    await idle();
    await page.until(`getComputedStyle(price).display === 'none'`);
    expect(await panel.ev(`document.querySelectorAll('#messages [data-tool-block]').length`) === 1, 'made a second tool');
    expect(fs.readFileSync(seen, 'utf8').includes('<current_tool>'), 'code was not sent');
  });
  await check('Stop on the card undoes it', async () => {
    await panel.ev(inBlock(`(${runButton}.click(), true)`));
    await page.until(`getComputedStyle(price).display !== 'none' && getComputedStyle(ad).display !== 'none'`);
  });
  await check('the composer is not rebuilt while a reply comes in', async () => {
    await panel.ev(`document.querySelector('#msg').mark = true; document.querySelector('.chat').mark = true`);
    await type('What is this page?');
    await idle();
    expect(await panel.ev(`document.querySelector('#msg').mark && document.querySelector('.chat').mark && document.querySelector('#msg').value === ''`), 'rebuilt');
  });
  await check('the panel keeps the chat after it is closed', async () => {
    await panel.ev('window.old = true; location.reload()');
    await panel.until(`!window.old && document.querySelectorAll('.me').length === 3 && document.querySelector('.more')`);
  });
  await check('picking an element on the page attaches it', async () => {
    await clickIn('.more');
    await panel.until(`!document.querySelector('[data-pick]').disabled`);
    await clickIn('[data-pick]');
    await panel.until(`!document.querySelector('#more').matches(':popover-open')`);
    await sleep(500);
    await page.ev(`document.getElementById('price').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }))`);
    await panel.until(`document.querySelector('.picked')?.textContent.includes('Price: 250 dollars')`);
    await type('What is this?');
    await idle();
    expect(fs.readFileSync(seen, 'utf8').includes('<picked selector="#price">'), 'selector missing');
  });
  await check('a stopped bridge offers to reconnect, and reconnecting works', async () => {
    bridge.kill(); await sleep(400);
    await type('Hello?');
    await panel.until(`document.querySelector('[data-reconnect]')`);
    await clickIn('[data-reconnect]');
    bridge = startBridge(); await sleep(700);
    const r = await cli('connect', await code(panel), '--agent', 'claude');
    expect(r.code === 0, r.out);
    await panel.until(`document.querySelector('#ask')`);
  });
  await check('Settings shows which account is signed in, and the model menu lists all its models', async () => {
    await clickIn('[data-view=settings]');
    await panel.until(`document.querySelector('[data-use-account=claude]')?.textContent.includes('test@example.com')`);
    expect(await panel.ev(`document.querySelector('[data-use-account=claude]').textContent.includes('Claude Pro')`), 'plan missing');
    await panel.shot(path.join(shots, 'accounts.png'));
    await clickIn('[data-view=create]');
    await clickIn('.model');
    await panel.until(`document.querySelector('#models').matches(':popover-open') && document.querySelector('#models').textContent.includes('Fable 5.2')`);
    expect(await panel.ev(`document.querySelector('#models').textContent.includes('test@example.com') && !document.querySelector('#models').textContent.includes('Default (recommended)')`), 'menu content');
    await panel.shot(path.join(shots, 'models.png'));
    await clickIn('#models [data-choose]:not([aria-pressed=true])');
    await panel.until(`!document.querySelector('#models').matches(':popover-open') && document.querySelector('.model').textContent === 'Opus 5.5'`);
    expect(await panel.ev(`chrome.storage.local.get('settings').then(s => s.settings.model === 'claude-opus-5-5' && s.settings.account === 'claude')`), 'not saved');
  });
  await check('whichever model is chosen, the look is the same', async () => {
    const look = () => panel.ev(`(() => { const s = getComputedStyle(document.body), c = getComputedStyle(document.querySelector('#ask')); return [s.backgroundColor, s.fontFamily, c.borderRadius, c.boxShadow].join('|'); })()`);
    const use = (provider, account) => panel.ev(`chrome.storage.local.get('settings').then(s => chrome.storage.local.set({ settings: { ...s.settings, provider: '${provider}', account: '${account}' } }))`);
    const before = await look();
    await use('codex', 'codex');
    await panel.until(`document.querySelector('#msg').getAttribute('aria-label') === 'Message ChatGPT'`);
    expect(await look() === before, 'the look changed');
    await use('claude-code', 'claude');
    await panel.until(`document.querySelector('#msg').getAttribute('aria-label') === 'Message Claude'`);
  });
  for (const id of Object.keys((await send({ type: 'status' })).tools)) await send({ type: 'remove', id });
  await check('a connector is off until picked, and each call waits for an answer', async () => {
    await clickIn('[data-new]');
    await clickIn('.more');
    await panel.until(`document.querySelector('#more input') && document.querySelector('#more').textContent.includes('Needs sign-in')`);
    expect(await panel.ev(`document.querySelectorAll('#more input:checked').length === 0`), 'on by default');
    await clickIn('#more input');
    await panel.until(`document.querySelector('.more em')?.textContent === '1'`);
    await panel.ev(`document.querySelector('.more').click()`);
    for (const [button, reply] of [['no', 'I did not look.'], ['once', 'Your note says milk.']]) {
      await type('Check my notes');
      await panel.until(`document.querySelector('.call pre')?.textContent.includes('groceries')`);
      await panel.shot(path.join(shots, 'connector-ask.png'));
      await clickIn(`[data-allow="${button}"]`);
      await panel.until(`!document.querySelector('[data-stop]:not([hidden])') && [...document.querySelectorAll('.say')].at(-1).textContent === ${JSON.stringify(reply)}`);
    }
    await clickIn('.more');
    await panel.until(`document.querySelector('#more input:checked')`);
    await panel.shot(path.join(shots, 'connector-menu.png'));
    await clickIn('#more input');
    await panel.until(`!document.querySelector('.more em').textContent`);
    await panel.ev(`document.querySelector('.more').click()`);
  });
}

if (!process.env.REAL) {
  console.log('API keys');
  // The providers' replies are stubbed inside the panel, so no key or paid call is needed.
  await panel.ev(`window.__sent = []; window.__fetch = window.fetch; window.fetch = async (url, init) => {
    if (!/api\.(anthropic|openai)\.com/.test(url)) return __fetch(url, init);
    __sent.push({ url: String(url), headers: Object.fromEntries(new Headers(init.headers)), body: JSON.parse(init.body) });
    const events = list => new Response(list.map(([name, data]) => (name ? 'event: ' + name + String.fromCharCode(10) : '') + 'data: ' + (typeof data === 'string' ? data : JSON.stringify(data)) + String.fromCharCode(10, 10)).join(''), { headers: { 'content-type': 'text/event-stream' } });
    if (url.includes('openai')) return events([['', { id: '1', choices: [{ index: 0, delta: { role: 'assistant', content: 'From the OpenAI key.' } }] }], ['', { id: '1', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }], ['', '[DONE]']]);
    const stop = window.__stop || 'end_turn';
    return events([['message_start', { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }], ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'From the Anthropic key.' } }], ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 5 } }], ['message_stop', { type: 'message_stop' }]]);
  }`);
  const before = await panel.ev(`chrome.storage.local.get('settings').then(s => s.settings)`);
  const useKey = async (provider, apiModel) => {
    await panel.ev(`chrome.storage.local.set({ settings: { provider: '${provider}', apiProvider: '${provider}', apiKey: 'test-key', apiModel: '${apiModel}' } })`);
    await panel.until(`document.querySelector('[data-view=create]')`);
    await clickIn('[data-view=create]');
    await panel.ev(`document.querySelector('[data-new]').click()`);
    await panel.until(`!!document.querySelector('.empty #msg')`);
  };
  const lastSaid = () => panel.ev(`[...document.querySelectorAll('.say')].at(-1)?.textContent`);
  await check('an Anthropic key chats through the AI SDK', async () => {
    await useKey('anthropic', 'claude-opus-5-5');
    await type('Hello');
    await idle();
    expect(await lastSaid() === 'From the Anthropic key.', await panel.ev(`document.querySelector('.log').textContent`));
    const sent = await panel.ev(`__sent.at(-1)`);
    expect(sent.headers['x-api-key'] === 'test-key' && sent.headers['anthropic-dangerous-direct-browser-access'] === 'true', 'headers: ' + JSON.stringify(sent.headers));
    expect(sent.body.model === 'claude-opus-5-5' && sent.body.fallbacks === 'default' && sent.body.max_tokens === 16000, 'body: ' + JSON.stringify({ ...sent.body, system: 0, messages: 0 }));
  });
  await check('a refusal is said, not shown as an empty answer', async () => {
    await panel.ev(`window.__stop = 'refusal'`);
    await type('Hello again');
    await panel.until(`document.querySelector('.err')?.textContent.includes('declined')`);
    await panel.ev(`window.__stop = ''`);
  });
  await check('an OpenAI key chats through the AI SDK', async () => {
    await useKey('openai', 'test-model');
    await type('Hello');
    await idle();
    expect(await lastSaid() === 'From the OpenAI key.', await panel.ev(`document.querySelector('.log').textContent`));
    const sent = await panel.ev(`__sent.at(-1)`);
    expect(sent.url.endsWith('/chat/completions') && sent.body.model === 'test-model' && sent.headers.authorization === 'Bearer test-key', sent.url);
  });
  await panel.ev(`window.fetch = __fetch; chrome.storage.local.set({ settings: ${JSON.stringify(before)} })`);
}

console.log('Templates');
await check('color picker card appears on the page', async () => {
  await install('t-color', await template('color-picker.html'));
  await page.until(card('t-color', `c.querySelector('#hex').textContent === '#4338ca'`));
});
await check('your HTML changes state on the page', async () => {
  await page.ev(card('t-color', `(c.querySelector('#manual').value = '#ff0000', c.querySelector('#manual').dispatchEvent(new Event('input')), true)`));
  await page.until(card('t-color', `c.querySelector('#rgb').textContent === 'rgb(255, 0, 0)'`));
});
await check('currency converter with live rates', async () => {
  await install('t-fx', await template('currency.html'));
  await page.until(card('t-fx', `/^[0-9.]+ EUR$/.test(c.querySelector('#out').textContent)`), 15000);
});
await check('element hider hides what you click', async () => {
  await install('t-hide', await template('element-hider.html'));
  await page.until(card('t-hide', `(c.querySelector('#pick').click(), true)`));
  await sleep(200);
  await page.ev(`document.getElementById('ad').dispatchEvent(new MouseEvent('click', {bubbles: true, composed: true, cancelable: true}))`);
  await page.until(`getComputedStyle(document.getElementById('ad')).display === 'none'`);
});
await check('page tools come back after reload', async () => {
  await page.ev('location.reload()');
  await sleep(800);
  for (const id of ['t-color', 't-fx', 't-hide']) await page.until(card(id, 'true'));
  await page.until(`getComputedStyle(document.getElementById('ad')).display === 'none'`);
});
await page.shot(path.join(shots, 'dock.png'));
await check('stopping removes the card and undoes the change', async () => {
  await send({ type: 'stop', id: 't-hide' });
  await page.until(`getComputedStyle(document.getElementById('ad')).display !== 'none' && !(${card('t-hide', 'true')})`);
});
await check('calculator runs in a sandboxed panel frame', async () => {
  await panel.ev(`document.querySelector('[data-view=tools]').click()`);
  await panel.until(`[...document.querySelectorAll('#library li')].some(li => li.textContent.includes('Calculator'))`);
  await panel.ev(`[...document.querySelectorAll('#library li')].find(li => li.textContent.includes('Calculator')).querySelector('button').click()`);
  const frame = await frameTarget('#keys button');
  for (const k of ['7', '*', '6', '=']) await frame.ev(`[...document.querySelectorAll('#keys button')].find(b => b.textContent === '${k}').click()`);
  await frame.until(`document.querySelector('#screen').value === '42'`);
  await panel.ev(`document.querySelector('#back').click()`);
  await panel.until(`document.querySelector('#viewer').hidden && !!document.querySelector('#library [data-run]')`);
  await frame.until(`document.querySelector('#screen').value === '42'`); // still running after Back
  await panel.ev(`document.querySelector('#library [data-run]').click()`);
  await panel.until(`!document.querySelector('#viewer').hidden`);
  await frame.until(`document.querySelector('#screen').value === '42'`);
  await panel.ev(`document.querySelector('#back').click()`);
  await panel.ev(`document.querySelector('#library [data-end]').click()`);
  await panel.until(`!document.querySelector('#stage iframe')`);
});

console.log('Permissions');
await check('sensitive tool does not run before approval', async () => {
  const r = await install('t-deny', tool({ name: 'deny', surface: 'background', capabilities: ['history'] }, `tk.log('info', 'ran')`), false);
  expect(r.needsApproval?.[0] === 'history', 'no approval requested');
  await sleep(400);
  expect(!(await logs('t-deny')).length, 'ran anyway');
});
await check('approval dialog in the panel works', async () => {
  await send({ type: 'save', id: 't-ui', html: tool({ name: 'ui-approve', surface: 'background', capabilities: ['tabs'] }, `tk.log('info', 'tabs ' + (await chrome.tabs.query({})).length)`) });
  await panel.ev(`document.querySelector('[data-view=tools]').click()`);
  await panel.until(`[...document.querySelectorAll('#library li')].some(li => li.textContent.includes('ui-approve'))`);
  await panel.ev(`[...document.querySelectorAll('#library li')].find(li => li.textContent.includes('ui-approve')).querySelector('[data-run]').click()`);
  await panel.until(`document.querySelector('#approve').open`);
  await panel.ev(`document.querySelector('#approve button[value=yes]').click()`);
  await waitLog('t-ui', 'tabs ');
});
await check('cancelling the approval runs nothing', async () => {
  await send({ type: 'save', id: 't-no', html: tool({ name: 'ui-cancel', surface: 'background', capabilities: ['history'] }, `tk.log('info', 'ran')`) });
  await panel.until(`[...document.querySelectorAll('#library li')].some(li => li.textContent.includes('ui-cancel'))`);
  await panel.ev(`[...document.querySelectorAll('#library li')].find(li => li.textContent.includes('ui-cancel')).querySelector('[data-run]').click()`);
  await panel.until(`document.querySelector('#approve').open`);
  await panel.ev(`document.querySelector('#approve button[value=no]').click()`);
  await sleep(400);
  expect(!(await send({ type: 'status' })).running['t-no'], 'it ran');
});
await check('undeclared API is refused, extension storage is out of reach, bridge is blocked', async () => {
  await install('t-limit', tool({ name: 'limit', surface: 'background', capabilities: ['network'] }, `
    await chrome.bookmarks.getTree().then(() => tk.log('info', 'LEAK bookmarks'), e => tk.log('info', 'refused bookmarks'));
    tk.log('info', 'storage ' + JSON.stringify(await chrome.storage.local.get(null)));
    let leak = '';
    for (const at of ['127.0.0.1:7717', '127.0.0.1:${PORT}', 'localhost:${PORT}', 'x.localhost:${PORT}', '0.0.0.0:${PORT}', '[::1]:${PORT}', '[::ffff:127.0.0.1]:${PORT}'])
      await tk.fetch('http://' + at + '/status').then(() => { leak += at + ' '; }, e => { if (!e.message.includes('bridge')) leak += at + ' '; });
    tk.log('info', leak ? 'LEAK bridge ' + leak : 'refused bridge');`));
  const all = await waitLog('t-limit', 'refused bridge');
  expect(all.some(l => l.includes('refused bookmarks')), 'bookmarks allowed');
  expect(all.includes('info: storage {}'), 'saw other storage: ' + all);
});
await check('a web page cannot reach the bridge', async () => {
  const r = await page.ev(`fetch('http://127.0.0.1:${PORT}/tools', {headers: {'x-toolsmith-token': 'x'}}).then(r => r.status, () => 'blocked')`);
  expect(r === 'blocked', 'got ' + r);
});

console.log('Extension APIs from a tool');
const apis = {
  tabs: `const t = await chrome.tabs.create({ url: 'about:blank', active: false }); await chrome.tabs.remove(t.id);`,
  windows: `await chrome.windows.getAll();`,
  tabGroups: `await chrome.tabGroups.query({});`,
  bookmarks: `const b = await chrome.bookmarks.create({ title: 'ts', url: 'https://example.com/' }); await chrome.bookmarks.remove(b.id);`,
  history: `await chrome.history.addUrl({ url: 'https://example.com/h' }); const h = await chrome.history.search({ text: 'example.com/h' }); if (!h.length) throw new Error('no history');`,
  downloads: `await chrome.downloads.download({ url: 'data:text/plain,hello', filename: 'toolsmith-test.txt' });`,
  notifications: `await chrome.notifications.create({ title: 't', message: 'm' });`,
  cookies: `await chrome.cookies.set({ url: 'https://example.com/', name: 'ts', value: '1' }); if ((await chrome.cookies.get({ url: 'https://example.com/', name: 'ts' })).value !== '1') throw new Error('no cookie');`,
  contextMenus: `await chrome.contextMenus.create({ id: 'm', title: 'Toolsmith test', contexts: ['all'] }); await chrome.contextMenus.update('m', { title: 'x' });`,
  declarativeNetRequest: `await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [9], addRules: [{ id: 9, priority: 1, action: { type: 'block' }, condition: { urlFilter: '||blocked.invalid', resourceTypes: ['image'] } }] });`,
  sessions: `await chrome.sessions.getRecentlyClosed();`,
  topSites: `await chrome.topSites.get();`,
  readingList: `await chrome.readingList.query({});`,
  tts: `await chrome.tts.getVoices();`,
  idle: `await chrome.idle.queryState(60);`,
  power: `await chrome.power.requestKeepAwake('system'); await chrome.power.releaseKeepAwake();`,
  system: `await chrome.system.cpu.getInfo(); await chrome.system.memory.getInfo();`,
  webNavigation: `await chrome.webNavigation.getAllFrames({ tabId: 1 }).catch(e => { if (e.message.includes('capabilities')) throw e; });`,
  network: `const r = await tk.fetch(${JSON.stringify(SITE)}); if (!(await r.text()).includes('Test shop')) throw new Error('bad body');`,
  alarms: `await chrome.alarms.create('soon', { delayInMinutes: 5 }); const a = await chrome.alarms.getAll(); if (a[0].name !== 'soon') throw new Error('name ' + a[0].name);`
};
await install('t-api', tool({ name: 'api', surface: 'background', capabilities: Object.keys(apis) },
  Object.entries(apis).map(([k, v]) => `try { ${v} tk.log('info', 'PASS ${k}'); } catch (e) { tk.log('info', 'BAD ${k} ' + e.message); }`).join('\n') + `\ntk.log('info', 'DONE');`));
const results = await waitLog('t-api', 'DONE', 20000).catch(e => [e.message]);
for (const name of Object.keys(apis)) await check(`chrome ${name}`, async () => expect(results.includes('info: PASS ' + name), results.find(l => l.includes(name)) || results.join()));

console.log('Events, persistence, other surfaces');
await check('background tool receives an alarm event', async () => {
  await install('t-alarm', tool({ name: 'alarm', surface: 'background', capabilities: ['alarms'] }, `
    chrome.alarms.onAlarm.addListener(a => tk.log('info', 'fired ' + a.name));
    await chrome.alarms.create('x', { when: Date.now() + 1500 });`));
  await waitLog('t-alarm', 'fired x', 40000);
});
await check('page tool receives a browser event', async () => {
  await install('t-ev', tool({ name: 'ev', surface: 'page', capabilities: ['bookmarks'] }, `
    chrome.bookmarks.onCreated.addListener((id, b) => { root.querySelector('p').textContent = 'saw ' + b.title; });
    await new Promise(r => setTimeout(r, 300));
    await chrome.bookmarks.create({ title: 'evt', url: 'https://example.com/e' });`, '<p>waiting</p>'));
  await page.until(card('t-ev', `c.querySelector('p').textContent === 'saw evt'`));
});
await check('background tool runs code inside an open page', async () => {
  await page.ev('window.pageSecret = 7');
  await chrome.cdp('Target.activateTarget', { targetId: page.targetId });
  await install('t-run', tool({ name: 'run', surface: 'background', capabilities: ['pages', 'tabs'] }, `
    const [t] = await chrome.tabs.query({ url: ${JSON.stringify(SITE + '*').replace(/:\d+/, '')} });
    tk.log('info', 'h1 ' + await tk.page.run('document.querySelector("h1").textContent', { tabId: t.id }));
    tk.log('info', 'main ' + await tk.page.run('window.pageSecret', { tabId: t.id, world: 'MAIN' }));`));
  const all = await waitLog('t-run', 'main ');
  expect(all.includes('info: h1 Test shop') && all.includes('info: main 7'), all.join());
});
await check('content-script style tool with no card', async () => {
  await install('t-cs', tool({ name: 'cs', surface: 'page', ui: false }, `document.documentElement.dataset.cs = 'yes'; tk.onCleanup(() => delete document.documentElement.dataset.cs);`));
  await page.until(`document.documentElement.dataset.cs === 'yes'`);
});
await check('syntax errors are reported, not silent', async () => {
  await send({ type: 'save', id: 't-bad', html: tool({ name: 'bad' }, `const = ;`) });
  await send({ type: 'run', id: 't-bad' }).then(() => { throw new Error('ran'); }, e => expect(e.message.includes('Syntax'), e.message));
});

console.log('CLI folder');
const file = path.join(work, 'tools', 'hello.html');
await check('a file in the folder appears in the extension', async () => {
  fs.writeFileSync(file, tool({ name: 'From CLI' }, '', '<b>version one</b>'));
  await panel.until(`chrome.storage.local.get('tools').then(s => !!s.tools['cli:hello.html'])`);
});
await check('runs, and saving the file again updates the page live', async () => {
  await send({ type: 'run', id: 'cli:hello.html' });
  await page.until(card('cli:hello.html', `c.querySelector('b').textContent === 'version one'`));
  fs.writeFileSync(file, tool({ name: 'From CLI' }, '', '<b>version two</b>'));
  await page.until(card('cli:hello.html', `c.querySelector('b').textContent === 'version two'`));
});
await check('status command sees the extension and tool logs', async () => {
  fs.writeFileSync(file, tool({ name: 'From CLI' }, `tk.log('info', 'hello from page')`, '<b>three</b>'));
  await waitLog('cli:hello.html', 'hello from page');
  const { out } = await cli('status');
  expect(out.includes('hello from page') && out.includes('extensionLastSeen'), out.slice(0, 200));
});
await check('deleting the file removes the tool', async () => {
  fs.rmSync(file);
  await page.until(`!(${card('cli:hello.html', 'true')})`);
});

if (process.env.REAL) {
  console.log('Chat → Claude Code → running tool (real model)');
  for (const id of Object.keys((await send({ type: 'status' })).running)) await send({ type: 'stop', id });
  const ask = async (prompt, fresh = true) => {
    await clickIn('[data-view=create]');
    if (fresh) await clickIn('[data-new]');
    await type(prompt);
    await sleep(500);
    await idle(240000);
    expect(!await panel.ev(`document.querySelector('.log .err')?.textContent`), await panel.ev(`document.querySelector('.log .err')?.textContent`));
    return Object.values((await send({ type: 'status' })).tools).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  };
  const runFromChat = async () => {
    await chrome.cdp('Target.activateTarget', { targetId: panel.targetId }); // a real side panel is always visible
    await panel.ev(inBlock(`(${runButton}.click(), true)`));
    await sleep(400);
    if (await panel.ev(`document.querySelector('#approve').open`)) await clickIn('#approve button[value=yes]');
  };
  let made;
  await check('prompt: a page tool that changes the page', async () => {
    made = await ask('Make a page tool with one button labelled "Grayscale" that toggles all images on the page to grayscale using img.style.filter.');
    await runFromChat();
    await page.until(card(made.id, `[...c.querySelectorAll('button')].some(b => /grayscale/i.test(b.textContent))`), 15000);
    await page.ev(card(made.id, `([...c.querySelectorAll('button')].find(b => /grayscale/i.test(b.textContent)).click(), true)`));
    await page.until(`document.getElementById('img').style.filter.includes('grayscale')`);
    await page.shot(path.join(shots, 'generated.png'));
  });
  await check('follow-up prompt edits the same tool live', async () => {
    const next = await ask('Also add a second button labelled "Count links" that writes the number of links on the page into the card as "Links: N".', false);
    expect(next.id === made.id, 'made a new tool');
    await page.until(card(made.id, `[...c.querySelectorAll('button')].some(b => /count links/i.test(b.textContent))`), 15000);
    await page.ev(card(made.id, `([...c.querySelectorAll('button')].find(b => /count links/i.test(b.textContent)).click(), true)`));
    await page.until(card(made.id, `c.textContent.includes('Links: 2')`));
  });
  await check('prompt: a tool using a chrome API, approved by the user', async () => {
    const t = await ask('Make a background tool that, as soon as it starts, bookmarks https://example.org/ with the title "Made by chat" and then logs "bookmarked" with tk.log.');
    expect(t.capabilities.includes('bookmarks'), 'capabilities: ' + t.capabilities);
    await runFromChat();
    await waitLog(t.id, 'bookmarked', 15000)
    expect(await panel.ev(`chrome.bookmarks.search({ title: 'Made by chat' }).then(r => r.length)`), 'no bookmark');
  });
  await panel.shot(path.join(shots, 'chat.png'));
}

await cli('stop');
await chrome.close();
bridge.kill();
site.close();
fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${failed ? failed + ' FAILED' : 'All passed'}. Screenshots in ${shots}`);
process.exit(failed ? 1 : 0);
