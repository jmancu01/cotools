// Chrome's on-device model as a streaming AI SDK language model.
const textOf = content => typeof content === 'string' ? content : content.filter(p => p.type === 'text').map(p => p.text).join('');

export async function builtinStatus() {
  try {
    const status = await globalThis.LanguageModel?.availability();
    if (['available', 'downloadable', 'downloading'].includes(status)) return status;
  } catch { /* Browser policy can block this API. */ }
  return 'unavailable';
}

// Called directly from a click so Chrome can authorize the first download.
// The chat gets a fresh session with its own instructions and history.
export async function prepareBuiltin(signal, progress) {
  const session = await LanguageModel.create({
    signal,
    monitor: m => m.addEventListener('downloadprogress', e => progress(e.loaded)),
  });
  session.destroy();
}

export const chromeModel = ({ onDownload } = {}) => ({
  specificationVersion: 'v4',
  provider: 'chrome',
  modelId: 'built-in',
  supportedUrls: {},
  async doGenerate() { throw new Error('Only streaming is supported.'); },
  async doStream({ prompt, abortSignal }) {
    const status = await builtinStatus();
    if (status === 'unavailable') throw new Error('Gemini Nano is unavailable. Try a template or choose another model in Settings.');
    const turns = prompt.map(m => ({ role: m.role, content: textOf(m.content) }));
    // The first use downloads the model, which can take a while.
    const monitor = m => m.addEventListener('downloadprogress', e => onDownload?.(e.loaded));
    const tooBig = e => e.name === 'QuotaExceededError' ? new Error('This is too much for Gemini Nano. Start a new chat or turn off page context.') : e;
    let session;
    try {
      session = await LanguageModel.create({ monitor, initialPrompts: turns.slice(0, -1), signal: abortSignal });
    } catch (e) {
      if (e.name === 'NotAllowedError') throw new Error('Open Setup and permissions in Settings to enable Gemini Nano.');
      throw tooBig(e);
    }
    let reader, closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      abortSignal?.removeEventListener('abort', stop);
      session.destroy();
    };
    const stop = () => {
      reader?.cancel().catch(() => {});
      close();
    };
    return {
      stream: new ReadableStream({
        start(out) {
          out.enqueue({ type: 'stream-start', warnings: [] });
          out.enqueue({ type: 'text-start', id: '0' });
          try {
            abortSignal?.throwIfAborted();
            reader = session.promptStreaming(turns.at(-1).content, { signal: abortSignal }).getReader();
            abortSignal?.addEventListener('abort', stop, { once: true });
          } catch (e) { close(); throw tooBig(e); }
        },
        async pull(out) {
          try {
            const { done, value } = await reader.read();
            abortSignal?.throwIfAborted();
            if (closed) return;
            if (!done) return out.enqueue({ type: 'text-delta', id: '0', delta: value });
            out.enqueue({ type: 'text-end', id: '0' });
            out.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: { inputTokens: {}, outputTokens: {} } });
            close();
            out.close();
          } catch (e) { close(); out.error(tooBig(e)); }
        },
        cancel: stop
      })
    };
  }
});
