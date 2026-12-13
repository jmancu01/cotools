#!/usr/bin/env node
// Splodge CLI: lets the extension chat with the Claude Code or Codex on this computer, and serves ./tools to it.
//   node bridge/splodge.mjs connect <code> [--agent claude|codex]   pair with the extension, then leave the bridge running
//   node bridge/splodge.mjs serve [folder]                          run the bridge in this terminal
//   node bridge/splodge.mjs new <name> | status | stop | restart | setup
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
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
const AGENTS = { claude: 'Claude Code', codex: 'Codex' };
// "claude" and "codex" are the sign-ins this computer already has. Extra ones, like "claude-2", each get a private
// folder that the agent keeps its own sign-in in.
const extraFolder = process.env.TOOLSMITH_ACCOUNTS || path.join(os.homedir(), '.splodge', 'accounts');
const extraHome = id => path.join(extraFolder, id);
const isExtra = id => /^(claude|codex)-\d+$/.test(id);
const extras = () => fs.existsSync(extraFolder) ? fs.readdirSync(extraFolder).filter(isExtra).sort() : [];
const agentOf = id => String(id).split('-')[0];
const knownAccount = id => Object.hasOwn(AGENTS, id) || (typeof id === 'string' && isExtra(id) && fs.existsSync(extraHome(id)));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fail = message => { console.error(message); process.exit(1); };

const args = process.argv.slice(2);
const flag = args.indexOf('--agent');
const wanted = flag >= 0 ? args.splice(flag, 2)[1] : null;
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
  setup();
  console.log('Done. The extension now knows where this command lives.');
} else if (command === 'connect') {
  await connect(arg);
} else if (command === 'serve') {
  serve(path.resolve(arg || path.join(root, 'tools')));
} else {
  fail('Commands: connect <code> | serve [folder] | new <name> | status | stop | restart | setup');
}

// An extension can't see its own folder path, so leave it a note for the connect prompt.
function setup() {
  try { fs.writeFileSync(path.join(root, 'extension/local.json'), JSON.stringify({ bridge: self })); } catch {}
}

async function connect(code) {
  if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code || '')) fail('Usage: connect <code>  (copy the prompt from Splodge)');
  // Trust the agent that is running this over the one that was picked on screen.
  const agent = process.env.CLAUDECODE ? 'claude'
    : Object.keys(process.env).some(k => /^CODEX_(SANDBOX|THREAD|SESSION|CI)/.test(k)) ? 'codex' : wanted || 'claude';
  if (!Object.hasOwn(AGENTS, agent)) fail('--agent must be claude or codex');
  try { execFileSync(agent, ['--version'], { stdio: 'pipe', timeout: 20_000 }); }
  catch { fail(`Could not run "${agent}". Install ${AGENTS[agent]} and sign in, then try again.`); }
  await import('ai').catch(() => fail(`Splodge is missing its packages. Run "pnpm install" in ${root}, then try again.`));
  setup();
  if ((await local('/status'))?.version !== VERSION) await start();
  await local('/allow', { code, agent });
  console.log('Waiting for Splodge in Chrome…');
  for (let i = 0; i < 240; i++) {
    if ((await local('/status'))?.paired === code) {
      console.log(`Connected. Splodge now uses your ${AGENTS[agent]}. The bridge keeps running in the background; stop it with: node "${self}" stop`);
      process.exit(0);
    }
    await sleep(500);
  }
  fail('Splodge did not answer. Keep its connect screen open in Chrome, copy the prompt again, and retry.');
}

// Starts the bridge in the background, replacing one that is already running.
async function start() {
  if (await local('/quit', {})) await sleep(400);
  const log = fs.openSync(logFile, 'w', 0o600);
  spawn(process.execPath, [self, 'serve'], { detached: true, stdio: ['ignore', log, log], env: process.env }).unref();
  for (let i = 0; i < 40; i++) { if (await local('/status')) return; await sleep(150); }
  fail(`The bridge did not start. See ${logFile}`);
}

// Agents run on the user's plan: leave out API keys (they would be billed) and the session we were started from.
function agentEnv(account) {
  const env = { ...process.env };
  const keep = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_HOME'];
  for (const k in env) if (/^(CLAUDE|CODEX_|ANTHROPIC_|OPENAI_)/.test(k) && !keep.includes(k)) delete env[k];
  if (isExtra(account)) {
    delete env.CLAUDE_CODE_OAUTH_TOKEN;
    env[agentOf(account) === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'] = extraHome(account);
  }
  return env;
}

// Claude Code leaves its thinking empty unless asked for a summary. Turned off if this version doesn't know the flag.
let summaries = true;

// Both agents are cut down to text in, text out: no tools, no local settings, nothing saved, and no connectors
// unless the user picked some for this chat (Claude Code only). Then every call waits for their answer.
function agentCommand(agent, { system, model }) {
  const safeModel = /^[\w.\-[\]]+$/.test(model || '') ? model : null;
  if (agent === 'codex') {
    const off = ['shell_tool', 'unified_exec', 'multi_agent', 'goals', 'apps', 'plugins', 'hooks', 'image_generation', 'sleep_tool'];
    return { args: ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '-s', 'read-only',
      ...off.flatMap(f => ['--disable', f]), '-c', 'web_search="disabled"', ...(safeModel ? ['-m', safeModel] : []), '-'], before: `${system}\n\n---\n\n` };
  }
  return { args: [...claudeArgs, '--include-partial-messages', ...(summaries ? ['--thinking-display', 'summarized'] : []), '--strict-mcp-config', '--system-prompt', system, ...(safeModel ? ['--model', safeModel] : [])], before: '' };
}
const claudeArgs = ['-p', '--output-format', 'stream-json', '--verbose', '--tools', '', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence'];
// How Claude Code names a connector's tools: mcp__<server>__<tool>
const prefix = server => `mcp__${server.replace(/[^\w-]/g, '_')}__`;
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'splodge-')); // empty, so there is nothing to read

// Claude Code's control protocol: JSON lines both ways over stdin and stdout.
function control(child) {
  const waiting = new Map();
  const write = m => child.stdin.write(JSON.stringify(m) + '\n');
  return {
    write,
    ask: (subtype) => new Promise(resolve => {
      const request_id = randomUUID();
      waiting.set(request_id, resolve);
      write({ type: 'control_request', request_id, request: { subtype } });
    }),
    answer: (request_id, response) => write({ type: 'control_response', response: { subtype: 'success', request_id, response } }),
    received: m => { if (m.type === 'control_response') waiting.get(m.response.request_id)?.(m.response.response || {}); }
  };
}
// Connectors come up one by one after Claude Code starts, so ask until the wanted ones have settled.
async function mcpStatus(cli, wanted) {
  let servers = [];
  for (let i = 0; i < 40; i++) {
    servers = (await cli.ask('mcp_status')).mcpServers || [];
    const late = servers.some(s => s.status === 'pending' && (!wanted || wanted.includes(s.name)));
    if (!late && (servers.length || i >= 8)) break;
    await sleep(500);
  }
  return servers;
}
function lines(stream, each) {
  let buffer = '';
  stream.setEncoding('utf8').on('data', d => {
    buffer += d;
    const all = buffer.split('\n');
    buffer = all.pop();
    all.forEach(raw => { let m; try { m = JSON.parse(raw); } catch { return; } each(m); });
  });
  return () => { let m; try { m = JSON.parse(buffer); } catch { return; } buffer = ''; each(m); };
}

// Starts an agent only to ask it something about itself. No model call, so it costs nothing.
async function inquire(account, args, ask) {
  const cwd = scratch(), agent = agentOf(account);
  const child = spawn(agent, args, { cwd, env: agentEnv(account), timeout: 30_000 });
  child.stderr.resume();
  child.stdin.on('error', () => {});
  const gone = new Promise((_, reject) => {
    child.on('error', reject);
    child.on('close', () => reject(new Error(`${AGENTS[agent]} did not answer.`)));
  });
  try { return await Promise.race([ask(child), gone]); }
  finally {
    gone.catch(() => {});
    child.kill();
    child.on('close', () => fs.rmSync(cwd, { recursive: true, force: true }));
  }
}

const approvals = new Map(); // id -> (allow) => void

const askClaude = (account, ask, more = []) => inquire(account, [...claudeArgs, ...more, '--input-format', 'stream-json'], child => {
  const cli = control(child);
  lines(child.stdout, cli.received);
  return cli.ask('initialize').then(info => ask(cli, info));
});
// Where a connector's logo is: the one it declares, or else its own site's. The panel loads it from there.
const google = product => `https://www.gstatic.com/images/branding/product/2x/${product}_2020q4_48dp.png`;
const LOGOS = { // hosts whose icon is not at /favicon.ico
  ...Object.fromEntries(['gmail', 'drive', 'calendar', 'docs', 'sheets', 'slides'].map(p => [`${p}mcp.googleapis.com`, google(p)])),
  'api.anthropic.com': 'https://claude.ai/favicon.ico', 'mcp.supabase.com': 'https://supabase.com/favicon/apple-icon-180x180.png',
  'mcp.posthog.com': 'https://posthog.com/favicon.svg', 'os.finvisor.com': 'https://www.finvisor.com/favicon.ico', 'www.finvisor.ai': 'https://www.finvisor.ai/favicon.svg'
};
function logoOf({ serverInfo, config }) {
  const own = serverInfo?.icons?.filter(i => /^(https:|data:image\/)/.test(i.src)) || [];
  const declared = own.find(i => i.theme === 'light') || own.find(i => !i.theme);
  if (declared) return declared.src;
  if (!/^https:/.test(config?.url)) return; // one that runs on this computer
  const { hostname } = new URL(config.url);
  return LOGOS[hostname] || `https://${hostname.replace(/^(mcp|api)\./, '')}/favicon.ico`;
}
const known = new Map(); // account -> its connectors
async function listConnectors(account) {
  const servers = await askClaude(account, cli => mcpStatus(cli));
  known.set(account, servers.map(s => ({ name: s.name, status: s.status, tools: s.tools?.length || 0, logo: logoOf(s) })));
  return known.get(account);
}

// Who is signed in, and which models that plan offers.
async function describe(account) {
  const agent = agentOf(account), base = { id: account, agent, extra: isExtra(account), installed: true, signedIn: false, email: '', plan: '', models: [] };
  const words = s => String(s || '').replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase());
  try {
    if (agent === 'claude') {
      const { account: who = {}, models = [] } = await askClaude(account, (_, info) => info, ['--strict-mcp-config']);
      if (!who.email && !who.subscriptionType) return base;
      const all = new Map(); // "Default" is the same model as one of the others
      for (const m of models) if (m.value !== 'default') all.set(m.resolvedModel || m.value, m.displayName);
      return { ...base, signedIn: true, email: who.email || '', plan: words(who.subscriptionType), models: [...all].map(([id, name]) => ({ id, name })) };
    }
    return await inquire(account, ['app-server'], async child => {
      const waiting = new Map();
      let n = 0;
      lines(child.stdout, m => waiting.get(m.id)?.(m.result || {}));
      const write = m => child.stdin.write(JSON.stringify(m) + '\n');
      const call = (method, params = {}) => new Promise(resolve => { waiting.set(++n, resolve); write({ id: n, method, params }); });
      await call('initialize', { clientInfo: { name: 'splodge', version: '1' } });
      write({ method: 'initialized' });
      const { account: who } = await call('account/read');
      if (who?.type !== 'chatgpt') return base; // an API key here would be billed per use
      const { data = [] } = await call('model/list');
      return { ...base, signedIn: true, email: who.email || '', plan: `ChatGPT ${words(who.planType)}`,
        models: data.filter(m => !m.hidden).map(m => ({ id: m.model, name: m.displayName.replace(/-/g, ' ').replace(/^GPT /, 'GPT-'), main: m.isDefault || undefined })) };
    });
  } catch (e) { return { ...base, installed: e.code !== 'ENOENT', error: e.code === 'ENOENT' ? undefined : e.message }; }
}
const accounts = () => Promise.all([...Object.keys(AGENTS), ...extras()].map(describe));

// The agent opens its own sign-in page in the browser and keeps the result itself. Nothing passes through here.
async function signIn({ agent, account }, signal) {
  if (!Object.hasOwn(AGENTS, agent)) throw new Error('Unknown agent');
  let id = knownAccount(account) && agentOf(account) === agent ? account : null;
  const added = !id;
  if (added) {
    for (let n = 2; ; n++) if (!fs.existsSync(extraHome(`${agent}-${n}`))) { id = `${agent}-${n}`; break; }
    fs.mkdirSync(extraHome(id), { recursive: true, mode: 0o700 });
  }
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(agent, agent === 'claude' ? ['auth', 'login'] : ['login'], { env: agentEnv(id), stdio: 'ignore', timeout: 600_000, signal });
      child.on('error', e => reject(e.code === 'ENOENT' ? new Error(`${AGENTS[agent]} is not installed on this computer.`) : e));
      child.on('close', code => code === 0 ? resolve() : reject(new Error('The sign-in was not finished.')));
    });
    const all = await accounts(), me = all.find(a => a.id === id);
    if (!me?.signedIn) throw new Error('The sign-in was not finished.');
    const twin = added && me.email && all.find(a => a.id !== id && a.agent === agent && a.signedIn && a.email === me.email && a.plan === me.plan);
    if (twin) throw new Error(`That is ${me.email} again. Switch account on the sign-in page to add another one.`);
    return id;
  } catch (e) {
    if (added) await signOut(id);
    throw e;
  }
}
// Only for accounts added here. The computer's own sign-ins are left alone.
async function signOut(id) {
  if (!isExtra(id) || !fs.existsSync(extraHome(id))) throw new Error('Only accounts added in Splodge can be removed here.');
  await new Promise(resolve => {
    const child = spawn(agentOf(id), agentOf(id) === 'claude' ? ['auth', 'logout'] : ['logout'], { env: agentEnv(id), stdio: 'ignore', timeout: 20_000 });
    child.on('error', resolve); child.on('close', resolve);
  });
  fs.rmSync(extraHome(id), { recursive: true, force: true });
  known.delete(id);
}

// Turns what an agent says into the parts of an AI SDK UI message stream.
function parts(write) {
  let open = null, count = 0; // the text or reasoning part being written
  const close = () => { if (open) write({ type: `${open.kind}-end`, id: open.id }); open = null; };
  return {
    delta(kind, delta) {
      if (!delta) return;
      if (open?.kind !== kind) { close(); open = { kind, id: String(++count) }; write({ type: `${kind}-start`, id: open.id }); }
      write({ type: `${kind}-delta`, id: open.id, delta });
    },
    write(chunk) { close(); write(chunk); },
    close
  };
}

// Runs one reply into `out`, and returns when the agent is done.
async function chat(account, request, out, signal) {
  const agent = agentOf(account);
  const picked = agent === 'claude' && Array.isArray(request.connectors) ? request.connectors.filter(n => typeof n === 'string') : [];
  if (picked.length && !known.has(account)) await listConnectors(account);
  return new Promise((resolve, reject) => {
    let { args, before } = agentCommand(agent, { ...request, system: String(request.system) });
    if (picked.length) {
      const off = known.get(account).filter(c => !picked.includes(c.name)).map(c => prefix(c.name).slice(0, -2));
      args = [...args.filter(a => a !== '--strict-mcp-config'), '--input-format', 'stream-json', '--permission-prompt-tool', 'stdio',
        ...(off.length ? ['--disallowedTools', ...off] : [])];
    }
    const cwd = scratch();
    const child = spawn(agent, args, { cwd, env: agentEnv(account), timeout: 600_000, signal });
    const cli = control(child), readOnly = new Set(), asked = new Set();
    let full = '', error = '', stderr = '', done = false, gap = false;
    const say = text => {
      if (!text) return;
      if (gap && full) text = '\n\n' + text;
      gap = false;
      full += text;
      out.delta('text', text);
    };

    // Nothing from a connector runs until the person in the panel says yes.
    const permit = ({ request_id, request: r }) => {
      const deny = message => cli.answer(request_id, { behavior: 'deny', message });
      const connector = picked.find(n => r.tool_name?.startsWith(prefix(n)));
      if (r.subtype !== 'can_use_tool' || !connector) return deny('That is not available in this chat.');
      const id = randomUUID();
      asked.add(id);
      const call = { toolCallId: r.tool_use_id || id, providerExecuted: true, dynamic: true };
      approvals.set(id, allow => {
        approvals.delete(id);
        out.write({ type: 'tool-approval-response', approvalId: id, approved: allow });
        out.write(allow ? { type: 'tool-output-available', ...call, output: null } : { type: 'tool-output-denied', toolCallId: call.toolCallId });
        allow ? cli.answer(request_id, { behavior: 'allow', updatedInput: r.input }) : deny('The user did not allow this.');
      });
      out.write({ type: 'tool-input-available', ...call, toolName: r.tool_name.slice(prefix(connector).length), input: r.input, toolMetadata: { connector, readOnly: readOnly.has(r.tool_name) } });
      out.write({ type: 'tool-approval-request', approvalId: id, toolCallId: call.toolCallId });
    };

    const line = m => {
      if (agent === 'codex') {
        if (m.type === 'item.completed' && m.item.type === 'reasoning') out.delta('reasoning', m.item.text + '\n\n');
        if (m.type === 'item.completed' && m.item.type === 'agent_message') say((full ? '\n\n' : '') + m.item.text);
        if (m.type === 'turn.completed') done = true;
        if (m.type === 'turn.failed' || m.type === 'error') error = m.error?.message || m.message || 'Codex stopped early';
        return;
      }
      if (m.type === 'control_request') return permit(m);
      cli.received(m);
      const e = m.type === 'stream_event' && m.event;
      if (e?.type === 'content_block_start' && e.content_block.type === 'tool_use') gap = true;
      if (e?.type === 'content_block_delta' && e.delta.type === 'text_delta') say(e.delta.text);
      // Its own field, so it can never be read as part of the answer.
      if (e?.type === 'content_block_delta' && e.delta.type === 'thinking_delta') out.delta('reasoning', e.delta.thinking);
      if (m.type === 'result') {
        m.is_error ? error = m.result || 'Claude Code stopped early' : done = true;
        child.stdin.end();
      }
    };
    const flush = lines(child.stdout, line);
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });
    child.stdin.on('error', () => {});
    child.on('error', e => reject(e.code === 'ENOENT' ? new Error(`Could not find "${agent}" on this computer.`) : e));
    child.on('close', () => {
      flush();
      asked.forEach(id => approvals.delete(id));
      fs.rmSync(cwd, { recursive: true, force: true });
      done && !error ? resolve(full) : reject(new Error(error || stderr.trim().split('\n').at(-1) || `${AGENTS[agent]} gave no answer`));
    });
    const turns = request.messages;
    const prompt = before + (turns.length === 1 ? turns[0].content
      : turns.map(m => `### ${m.role}\n${m.content}`).join('\n\n') + '\n\nReply to the last user message only.');
    if (!picked.length) return child.stdin.end(prompt);
    cli.ask('initialize').then(() => mcpStatus(cli, picked)).then(servers => {
      for (const s of servers) for (const t of s.tools || []) if (t.annotations?.readOnly) readOnly.add(prefix(s.name) + t.name);
      cli.write({ type: 'user', message: { role: 'user', content: prompt } });
    });
  });
}

function firstName() {
  // Only used for "Good morning, …" in the panel; it stays on this computer.
  for (const [cmd, ...args] of [['git', 'config', '--global', 'user.name'], ['id', '-F']]) {
    try { const name = execFileSync(cmd, args, { stdio: 'pipe' }).toString().trim().split(/\s+/)[0]; if (name) return name; } catch {}
  }
  return '';
}

async function serve(folder) {
  const { createUIMessageStream, pipeUIMessageStreamToResponse } = await import('ai')
    .catch(() => fail(`Splodge is missing its packages. Run "pnpm install" in ${root}, then try again.`));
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
        const { agent, code } = offer;
        offer = null; paired = code;
        return reply(200, { token: secret.toString(), agent, name: firstName() });
      }
      if (req.url === '/allow') {
        const { code, agent } = JSON.parse(body);
        offer = { code, agent, until: Date.now() + 300_000, tries: 0 };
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
      if (req.url === '/accounts') return reply(200, { accounts: await accounts() });
      if (req.url === '/signin') {
        const gone = new AbortController(); // Cancel closes the request
        res.on('close', () => { if (!res.writableFinished) gone.abort(); });
        return reply(200, { account: await signIn(JSON.parse(body), gone.signal) });
      }
      if (req.url === '/signout') { await signOut(JSON.parse(body).account); return reply(200, {}); }
      if (req.url === '/connectors') {
        const { account = 'claude' } = body ? JSON.parse(body) : {};
        if (!knownAccount(account) || agentOf(account) !== 'claude') throw new Error('That account has no connectors here.');
        return reply(200, { connectors: await listConnectors(account) });
      }
      if (req.url === '/approve') {
        const { id, allow } = JSON.parse(body);
        approvals.get(id)?.(allow === true);
        return reply(200, {});
      }
      if (req.url === '/chat') {
        // The AI SDK's UI message stream. Closing the request (Stop, or closing the panel) stops the agent.
        const request = JSON.parse(body);
        const account = [request.account, request.agent, 'claude'].find(knownAccount);
        const gone = new AbortController();
        res.on('close', () => { if (!res.writableFinished) gone.abort(); });
        const stream = createUIMessageStream({
          onError: e => e.message,
          async execute({ writer }) {
            const out = parts(chunk => writer.write(chunk));
            const run = () => chat(account, request, out, gone.signal).catch(e => {
              if (!summaries || !/thinking-display/.test(e.message)) throw e;
              summaries = false;
              return run();
            });
            writer.write({ type: 'start' });
            await run();
            out.close();
            writer.write({ type: 'finish', finishReason: 'stop' });
          }
        });
        return pipeUIMessageStreamToResponse({ response: res, stream });
      }
      reply(404, { error: 'not found' });
    } catch (e) { reply(500, { error: e.message }); }
  });
  server.on('error', e => fail(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is the bridge already running? (status)` : e.message));
  server.listen(port, '127.0.0.1', () => {
    setup();
    console.log(`Splodge bridge on 127.0.0.1:${port}, watching ${folder}`);
  });
}
