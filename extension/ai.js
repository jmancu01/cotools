// The builder and tk.ai share one AI SDK stream consumer and never attach to a browser-agent session.
import { createAnthropic, createOpenAICompatible, streamText, toUIMessageStream } from './vendor/ai-sdk.js';
import { chromeModel } from './builtin.js';
import { native, approve } from './native.js';
import { nativeStream, readReply } from './chat.js';

export { builtinStatus } from './builtin.js';
export const DEFAULT_MODEL = 'claude-opus-5-5';

export const AGENTS = { 'claude-code': 'claude', codex: 'codex' }; // provider -> name the bridge uses
export const bridgeUrl = settings => `http://127.0.0.1:${settings.bridgePort || 7717}`;
// The account a bridge chat runs on. One from the other agent is ignored, so a Claude chat never goes to a ChatGPT sign-in.
export const accountOf = s => {
  const agent = AGENTS[s.provider || 'claude-code'];
  return s.account?.split('-')[0] === agent ? s.account : agent;
};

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

function viaApi(settings, system, messages, { signal, onDownload, onError }) {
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
  if (provider === 'builtin' && messages.some(m => m.images?.length))
    throw new Error('Chrome’s built-in model can’t read images. Choose another model.');
  const parts = messages.map(({ images, ...m }) => images?.length
    ? { ...m, content: [...images.map(i => ({ type: 'file', mediaType: i.mimeType, data: i.data })), { type: 'text', text: m.content }] }
    : m);
  const result = streamText({ model, instructions: system, messages: parts, abortSignal: signal, maxRetries: 1, onError() {}, ...options });
  return toUIMessageStream({ stream: result.stream, sendReasoning: true, onError });
}

export async function complete(settings, system, messages, live = {}) {
  // A tool may call tk.ai before an account has been picked, including on a Codex-only computer.
  if (!settings.provider && !settings.native) {
    const account = (await listAccounts(settings, live.signal)).find(a => a.signedIn);
    if (!account) throw new Error('Connect Claude Code or Codex in Tansy first.');
    settings = { ...settings, provider: account.agent === 'claude' ? 'claude-code' : 'codex', account: account.id };
  }
  const provider = settings.provider || 'claude-code';

  const controller = new AbortController();
  const signal = live.signal ? AbortSignal.any([live.signal, controller.signal]) : controller.signal;
  signal.throwIfAborted();
  // Preserve the original exception across the SDK's serialized error part, including offline and old-host hints.
  let failure;
  const onError = error => {
    failure = error;
    return error?.message || 'The model did not answer.';
  };
  const onDownload = part => live.onEvent?.({ type: 'download', part });
  try {
    const stream = AGENTS[provider] ? nativeStream({
      type: 'complete', provider: AGENTS[provider], account: accountOf(settings), system, messages,
      model: settings.model || undefined, connectors: live.connectors
    }, { signal, onError }) : viaApi(settings, system, messages, { signal, onDownload, onError });
    return await readReply(stream, signal, live.onEvent, () => failure);
  } finally {
    // Also close the native port if a view throws or a stream is rejected early.
    controller.abort();
  }
}
