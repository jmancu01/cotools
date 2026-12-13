// Every model, through Vercel's AI SDK. Whichever one answers, the caller gets the same UI message stream:
// the user's own Claude Code or Codex (through the bridge), an API key, or Chrome's built-in model.
import { DefaultChatTransport, streamText, toUIMessageStream, createAnthropic, createOpenAICompatible } from './vendor/ai-sdk.js';
import { chromeModel, builtinReady } from './builtin.js';

export { builtinReady };
export const DEFAULT_MODEL = 'claude-opus-5-5';

export const AGENTS = { 'claude-code': 'claude', codex: 'codex' }; // provider -> name the bridge uses
export const bridgeUrl = settings => `http://127.0.0.1:${settings.bridgePort || 7717}`;
export const isConnected = s => AGENTS[s.provider || 'claude-code'] ? !!s.bridgeToken : s.provider === 'builtin' || !!s.apiKey;
// The account a bridge chat runs on. One from the other agent is ignored, so a Claude chat never goes to a ChatGPT sign-in.
export const accountOf = s => {
  const agent = AGENTS[s.provider || 'claude-code'];
  return s.account?.split('-')[0] === agent ? s.account : agent;
};

// Chrome's own model is what is used while nothing else is connected.
export const withDefault = async s => isConnected(s) || s.bridgeToken || !await builtinReady() ? s : { ...s, provider: 'builtin', model: undefined };

const offline = message => Object.assign(new Error(message), { offline: true });
const OLD = 'Reconnect once to finish updating Splodge.';

// The bridge already speaks the AI SDK's stream protocol, so its stream is used as it comes.
function viaBridge(settings, agent, system, messages, { signal, connectors }) {
  if (!settings.bridgeToken) throw offline('Connect your agent first.');
  return new DefaultChatTransport({
    api: bridgeUrl(settings) + '/chat',
    headers: { 'x-toolsmith-token': settings.bridgeToken },
    prepareSendMessagesRequest: () => ({ body: { agent, account: accountOf(settings), system, messages, model: settings.model || undefined, connectors } }),
    async fetch(url, init) {
      const r = await fetch(url, init).catch(e => { throw e.name === 'AbortError' ? e : offline('Your agent is not connected right now.'); });
      if (r.status === 401) throw offline('This connection has expired.');
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Bridge error ${r.status}`);
      if (!r.headers.get('content-type')?.startsWith('text/event-stream')) throw offline(OLD); // an older bridge is still running
      return r;
    }
  }).sendMessages({ chatId: 'bridge', messages: [], trigger: 'submit-message', abortSignal: signal });
}

function viaApi(settings, system, messages, { signal, onDownload }) {
  const provider = settings.provider;
  let model, options = {};
  if (provider === 'anthropic') {
    if (!settings.apiKey) throw new Error('Add your Anthropic API key in Settings.');
    const anthropic = createAnthropic({ apiKey: settings.apiKey, headers: { 'anthropic-dangerous-direct-browser-access': 'true' } });
    model = anthropic(settings.apiModel || settings.model || DEFAULT_MODEL);
    options = { maxOutputTokens: 16000, providerOptions: { anthropic: { effort: 'medium', fallbacks: 'default' } } };
  } else if (provider === 'openai') {
    const name = settings.apiModel || settings.model;
    if (!settings.apiKey || !name) throw new Error('Add an API key and a model name in Settings.');
    model = createOpenAICompatible({ name: 'openai', apiKey: settings.apiKey, baseURL: (settings.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '') })(name);
  } else if (provider === 'builtin') model = chromeModel({ onDownload });
  else throw new Error('Unknown provider ' + provider);
  const result = streamText({ model, instructions: system, messages, abortSignal: signal, maxRetries: 1, onError() {}, ...options });
  return toUIMessageStream({ stream: result.stream, sendReasoning: true, onError: e => e.message });
}

// A reply must end with `finish`. One that stops short, or ends badly, is an error rather than half an answer.
function whole(stream, bridged) {
  const reader = stream.getReader();
  let finished = false;
  const dropped = () => (bridged ? offline : Error)('The connection dropped before the answer finished.');
  return new ReadableStream({
    async pull(out) {
      let part;
      try { part = await reader.read(); }
      catch (e) { return out.error(e.name === 'AbortError' ? e : dropped()); }
      if (part.done) return finished ? out.close() : out.error(dropped());
      const { value } = part;
      if (value.type === 'finish') {
        if (value.finishReason === 'content-filter') return out.error(new Error('The model declined this request.'));
        if (value.finishReason === 'length') return out.error(new Error('The answer was cut off. Ask for a smaller tool.'));
        finished = true;
      }
      if (value.type === 'error') finished = true; // the chat reports it
      out.enqueue(value);
    },
    cancel: reason => reader.cancel(reason)
  });
}

export async function stream(settings, system, messages, { signal, connectors, onDownload } = {}) {
  const provider = settings.provider || 'claude-code', agent = AGENTS[provider];
  const raw = agent ? await viaBridge(settings, agent, system, messages, { signal, connectors })
    : viaApi({ ...settings, provider }, system, messages, { signal, onDownload });
  return whole(raw, !!agent);
}

// The whole reply as text, for callers that don't show it as it arrives.
export async function complete(settings, system, messages, options = {}) {
  let text = '';
  for await (const part of await stream(settings, system, messages, options)) {
    if (part.type === 'error') throw new Error(part.errorText);
    if (part.type === 'text-delta') text += part.delta;
    if (part.type === 'tool-approval-request') await decide(settings, part.approvalId, false); // nobody is here to ask
  }
  return text;
}

async function bridgeCall(settings, path, body, signal) {
  const r = await fetch(bridgeUrl(settings) + path, {
    method: body ? 'POST' : 'GET', signal, headers: { 'content-type': 'application/json', 'x-toolsmith-token': settings.bridgeToken }, body: body && JSON.stringify(body)
  }).catch(e => { throw e.name === 'AbortError' ? e : new Error('Your agent is not connected right now.'); });
  // An older bridge that is still running doesn't know these.
  if (r.status === 404) throw Object.assign(new Error(OLD), { old: true });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || `Bridge error ${r.status}`);
  return data;
}
export const listConnectors = async (settings, account) => (await bridgeCall(settings, '/connectors', { account })).connectors;
export const listAccounts = async settings => (await bridgeCall(settings, '/accounts')).accounts;
export const signIn = async (settings, agent, account, signal) => (await bridgeCall(settings, '/signin', { agent, account }, signal)).account;
export const signOut = (settings, account) => bridgeCall(settings, '/signout', { account });
export const decide = (settings, id, allow) => bridgeCall(settings, '/approve', { id, allow });
