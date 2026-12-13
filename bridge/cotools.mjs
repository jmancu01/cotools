#!/usr/bin/env node
// Cotools CLI: optional folder sync for local HTML tools.
//   node bridge/cotools.mjs connect <code>   pair with the extension, then leave the bridge running
//   node bridge/cotools.mjs serve [folder]                          run the bridge in this terminal
//   node bridge/cotools.mjs new <name> | status | stop | restart
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(self), '..');
const port = Number(process.env.TOOLSMITH_PORT || 7717);
const tokenFile = process.env.TOOLSMITH_TOKEN_FILE || path.join(root, '.bridge-token');
const logFile = path.join(path.dirname(tokenFile), '.bridge.log');
const token = () => {
  if (!fs.existsSync(tokenFile)) fs.writeFileSync(tokenFile, randomBytes(24).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(tokenFile, 'utf8').trim();
};
const VERSION = 5; // raise when the extension needs something new from a running bridge
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fail = message => { console.error(message); process.exit(1); };

const args = process.argv.slice(2);
const flag = args.indexOf('--agent');
if (flag >= 0) args.splice(flag, 2); // Older connect prompts included an agent.
const [command = 'serve', arg] = args;

// Calls the running bridge. null means nothing is listening.
async function local(url, body) {
  const r = await fetch(`http://127.0.0.1:${port}${url}`, {
    method: body ? 'POST' : 'GET', headers: { 'x-toolsmith-token': token() }, body: body && JSON.stringify(body)
  }).catch(() => null);
  if (!r) return null;
  if (!r.ok) fail(`Something else is using port ${port}, or it has a different pairing token (${r.status}).`);
  return r.json();
}

if (command === 'new') {
  if (!arg || !/^[\w-]+$/.test(arg)) fail('Usage: new <name> (letters, numbers, - _)');
  const file = path.join(root, 'tools', `${arg}.html`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `<!-- toolsmith {"name":"${arg}","description":"","surface":"page"} -->
<button class="primary" id="go">Go</button>
<script>
root.querySelector('#go').addEventListener('click', () => tk.toast('Hello from ${arg}'));
</script>
`, { flag: 'wx' });
  console.log('Created', file);
} else if (command === 'status') {
  const s = await local('/status');
  if (!s) fail('The bridge is not running.');
  console.log(JSON.stringify(s, null, 2));
} else if (command === 'stop') {
  console.log(await local('/quit', {}) ? 'Stopped.' : 'The bridge was not running.');
} else if (command === 'restart') {
  await start();
  console.log('Running. The extension stays connected.');
} else if (command === 'setup') {
  console.log('Folder sync needs no setup. Open Folder sync in Cotools to copy the connect command.');
} else if (command === 'connect') {
  await connect(arg);
} else if (command === 'serve') {
  serve(path.resolve(arg || path.join(root, 'tools')));
} else {
  fail('Commands: connect <code> | serve [folder] | new <name> | status | stop | restart');
}

async function connect(code) {
  if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code || '')) fail('Usage: connect <code>  (copy the prompt from Cotools)');
  if ((await local('/status'))?.version !== VERSION) await start();
  await local('/allow', { code });
  console.log('Waiting for Cotools in Chrome…');
  for (let i = 0; i < 240; i++) {
    if ((await local('/status'))?.paired === code) {
      console.log(`Connected. Folder sync runs in the background. Stop it with node "${self}" stop`);
      process.exit(0);
    }
    await sleep(500);
  }
  fail('Cotools did not answer. Keep its connect screen open in Chrome, copy the prompt again, and retry.');
}

// Starts the bridge in the background, replacing one that is already running.
async function start() {
  if (await local('/quit', {})) await sleep(400);
  const log = fs.openSync(logFile, 'w', 0o600);
  spawn(process.execPath, [self, 'serve'], { detached: true, stdio: ['ignore', log, log], env: process.env }).unref();
  for (let i = 0; i < 40; i++) { if (await local('/status')) return; await sleep(150); }
  fail(`The bridge did not start. See ${logFile}`);
}

function firstName() {
  // Only used for "Good morning, …" in the panel; it stays on this computer.
  for (const [cmd, ...args] of [['git', 'config', '--global', 'user.name'], ['id', '-F']]) {
    try { const name = execFileSync(cmd, args, { stdio: 'pipe' }).toString().trim().split(/\s+/)[0]; if (name) return name; } catch {}
  }
  return '';
}

function serve(folder) {
  fs.mkdirSync(folder, { recursive: true });
  const secret = Buffer.from(token());
  const logs = [];
  let lastSeen = null, offer = null, paired = null;
  const same = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(b); return a.length === b.length && timingSafeEqual(a, b); };
  const server = http.createServer(async (req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    // Host check stops DNS rebinding; the token stops everything else. No CORS headers on purpose.
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) return reply(403, { error: 'bad host' });
    const trusted = same(req.headers['x-toolsmith-token'] || '', secret.toString());
    if (!trusted && req.url !== '/pair') return reply(401, { error: 'wrong pairing code' });
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) { body += chunk; if (body.length > 2e6) return reply(413, { error: 'too large' }); }
    try {
      if (req.url === '/pair') {
        // The extension trades its one-time code for the token, once, within five minutes of `connect`.
        if (offer && (Date.now() > offer.until || offer.tries > 500)) offer = null;
        if (!offer) return reply(200, { waiting: true });
        offer.tries++;
        if (!same(JSON.parse(body).code, offer.code)) return reply(200, { waiting: true });
        const { code } = offer;
        offer = null; paired = code;
        return reply(200, { token: secret.toString(), name: firstName() });
      }
      if (req.url === '/allow') {
        const { code } = JSON.parse(body);
        offer = { code, until: Date.now() + 300_000, tries: 0 };
        paired = null;
        return reply(200, {});
      }
      if (req.url === '/tools') {
        lastSeen = new Date().toISOString();
        const tools = fs.readdirSync(folder, { withFileTypes: true })
          .filter(f => f.isFile() && f.name.endsWith('.html'))
          .map(f => ({ file: f.name, html: fs.readFileSync(path.join(folder, f.name), 'utf8') }));
        return reply(200, { tools });
      }
      if (req.url === '/report') {
        for (const e of JSON.parse(body).entries) {
          logs.push(e);
          console.log(`[${e.level}] ${e.id}: ${e.message}`);
        }
        logs.splice(0, logs.length - 200);
        return reply(200, {});
      }
      if (req.url === '/status') return reply(200, { version: VERSION, folder, extensionLastSeen: lastSeen, paired, logs });
      if (req.url === '/quit') { reply(200, { ok: true }); server.close(); setTimeout(() => process.exit(0), 100); return; }
      reply(404, { error: 'not found' });
    } catch (e) { reply(500, { error: e.message }); }
  });
  server.on('error', e => fail(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is the bridge already running? (status)` : e.message));
  server.listen(port, '127.0.0.1', () => {
    console.log(`Cotools bridge on 127.0.0.1:${port}, watching ${folder}`);
  });
}
