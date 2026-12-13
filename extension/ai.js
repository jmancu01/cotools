import { native, approve } from './native.js';

export const DEFAULT_MODEL = 'claude-opus-5-5';

export const AGENTS = { 'claude-code': 'claude', codex: 'codex' }; // provider -> name the bridge uses
export const bridgeUrl = settings => `http://127.0.0.1:${settings.bridgePort || 7717}`;
export const isConnected = s => AGENTS[s.provider || 'claude-code'] ? !!s.native : s.provider === 'builtin' || !!s.apiKey;
// The account a bridge chat runs on. One from the other agent is ignored, so a Claude chat never goes to a ChatGPT sign-in.
export const accountOf = s => {
  const agent = AGENTS[s.provider || 'claude-code'];
  return s.account?.split('-')[0] === agent ? s.account : agent;
};

// Chrome's own model: what is used while nothing else is connected.
export const builtinReady = async () => !!globalThis.LanguageModel && await LanguageModel.availability().catch(() => 'unavailable') !== 'unavailable';
export const withDefault = async s => isConnected(s) || !await builtinReady() ? s : { ...s, provider: 'builtin', model: undefined };

export const nativeStatus = (provider, account, signal) => native({ type: 'status', provider, account }, { signal });
export const listConnectors = (settings, account = 'claude', signal) => native({ type: 'connectors', account }, { signal });
let discovering;
export function listAccounts(settings, signal) {
  // Independently cancellable lookups must never interrupt another consumer.
  if (signal) return native({ type: 'accounts' }, { signal });
  return discovering ??= native({ type: 'accounts' }).finally(() => { discovering = undefined; });
}
export const signIn = (settings, provider, account, signal) => native({ type: 'signin', provider, account }, { signal });
export const signOut = (settings, account) => native({ type: 'signout', account });
export const decide = (settings, id, allow) => approve(id, allow);

export async function complete(settings, system, messages, live = {}) {
  // A tool may call tk.ai before an account has been picked, including on a Codex-only computer.
  if (!settings.provider && !settings.native) {
    const account = (await listAccounts(settings, live.signal)).find(a => a.signedIn);
    if (!account) throw new Error('Connect Claude Code or Codex in Cotools first.');
    settings = { ...settings, provider: account.agent === 'claude' ? 'claude-code' : 'codex', account: account.id };
  }
  const provider = settings.provider || 'claude-code';
  if (AGENTS[provider]) return native({
    type: 'complete', provider: AGENTS[provider], account: accountOf(settings), system, messages,
    model: settings.model || undefined, connectors: live.connectors
  }, live);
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
