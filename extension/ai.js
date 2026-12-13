export const DEFAULT_MODEL = 'claude-opus-5-5';

export const AGENTS = { 'claude-code': 'claude', codex: 'codex' }; // provider -> name the bridge uses
export const bridgeUrl = settings => `http://127.0.0.1:${settings.bridgePort || 7717}`;
export const isConnected = s => AGENTS[s.provider || 'claude-code'] ? !!s.bridgeToken : s.provider === 'builtin' || !!s.apiKey;
// The account a bridge chat runs on. One from the other agent is ignored, so a Claude chat never goes to a ChatGPT sign-in.
export const accountOf = s => {
  const agent = AGENTS[s.provider || 'claude-code'];
  return s.account?.split('-')[0] === agent ? s.account : agent;
};

// Chrome's own model: what is used while nothing else is connected.
export const builtinReady = async () => !!globalThis.LanguageModel && await LanguageModel.availability().catch(() => 'unavailable') !== 'unavailable';
export const withDefault = async s => isConnected(s) || s.bridgeToken || !await builtinReady() ? s : { ...s, provider: 'builtin', model: undefined };

// Streams one reply from the user's own Claude Code or Codex. onEvent gets {type: 'thinking' | 'text', text}.
async function viaBridge(settings, agent, system, messages, { onEvent = () => {}, signal, connectors } = {}) {
  const offline = message => Object.assign(new Error(message), { offline: true });
  if (!settings.bridgeToken) throw offline('Connect your agent first.');
  const r = await fetch(bridgeUrl(settings) + '/chat', {
    method: 'POST', signal,
    headers: { 'content-type': 'application/json', 'x-toolsmith-token': settings.bridgeToken },
    body: JSON.stringify({ agent, account: accountOf(settings), system, messages, model: settings.model || undefined, connectors })
  }).catch(e => { throw e.name === 'AbortError' ? e : offline('Your agent is not connected right now.'); });
  if (r.status === 401) throw offline('This connection has expired.');
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Bridge error ${r.status}`);
  let text = '', rest = '', done = false;
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let part; !(part = await reader.read()).done;) {
    const lines = (rest + part.value).split('\n');
    rest = lines.pop();
    for (const m of lines.filter(Boolean).map(l => JSON.parse(l))) {
      if (m.type === 'error') throw new Error(m.error);
      if (m.type === 'done') { done = true; continue; }
      text += m.text || '';
      onEvent(m);
    }
  }
  if (!done) throw offline('The connection dropped before the answer finished.');
  return text;
}

async function bridgeCall(settings, path, body, signal) {
  const r = await fetch(bridgeUrl(settings) + path, {
    method: body ? 'POST' : 'GET', signal, headers: { 'content-type': 'application/json', 'x-toolsmith-token': settings.bridgeToken }, body: body && JSON.stringify(body)
  }).catch(e => { throw e.name === 'AbortError' ? e : new Error('Your agent is not connected right now.'); });
  // An older bridge that is still running doesn't know these.
  if (r.status === 404) throw Object.assign(new Error('Reconnect once to finish updating Splodge.'), { old: true });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || `Bridge error ${r.status}`);
  return data;
}
export const listConnectors = async (settings, account) => (await bridgeCall(settings, '/connectors', { account })).connectors;
export const listAccounts = async settings => (await bridgeCall(settings, '/accounts')).accounts;
export const signIn = async (settings, agent, account, signal) => (await bridgeCall(settings, '/signin', { agent, account }, signal)).account;
export const signOut = (settings, account) => bridgeCall(settings, '/signout', { account });
export const decide = (settings, id, allow) => bridgeCall(settings, '/approve', { id, allow });

export async function complete(settings, system, messages, live = {}) {
  const provider = settings.provider || 'claude-code';
  if (AGENTS[provider]) return viaBridge(settings, AGENTS[provider], system, messages, live);
  const signal = live.signal;
  if (provider === 'anthropic') {
    if (!settings.apiKey) throw new Error('Add your Anthropic API key in Settings.');
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': settings.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'server-side-fallback-2026-07-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model: settings.apiModel || settings.model || DEFAULT_MODEL, max_tokens: 16000, system, messages,
        output_config: { effort: 'medium' }, fallbacks: 'default'
      })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || `API error ${r.status}`);
    if (j.stop_reason === 'refusal') throw new Error('The model declined this request.');
    if (j.stop_reason === 'max_tokens') throw new Error('The answer was cut off. Ask for a smaller tool.');
    return j.content.filter(b => b.type === 'text').map(b => b.text).join('');
  }
  if (provider === 'openai') {
    const model = settings.apiModel || settings.model;
    if (!settings.apiKey || !model) throw new Error('Add an API key and a model name in Settings.');
    const base = (settings.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
    const r = await fetch(`${base}/chat/completions`, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, ...messages] })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || `API error ${r.status}`);
    return j.choices[0].message.content;
  }
  if (provider === 'builtin') {
    if (!globalThis.LanguageModel) throw new Error("Chrome's built-in model is not available in this browser.");
    if (await LanguageModel.availability() === 'unavailable') throw new Error("This computer can't run Chrome's built-in model.");
    // The first use downloads it, which can take a while.
    const monitor = m => m.addEventListener('downloadprogress', e => live.onEvent?.({ type: 'download', part: e.loaded }));
    const session = await LanguageModel.create({ monitor, initialPrompts: [{ role: 'system', content: system }, ...messages.slice(0, -1)] });
    try { return await session.prompt(messages.at(-1).content, { signal }); }
    catch (e) { throw e.name === 'QuotaExceededError' ? new Error('This is too much for Chrome’s built-in model. Start a new chat, or connect Claude or ChatGPT.') : e; }
    finally { session.destroy(); }
  }
  throw new Error('Unknown provider ' + provider);
}
