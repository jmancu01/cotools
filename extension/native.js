// Each call has a dedicated port. An approval can only return to the CLI that requested it.
const approvals = new Map();
const offline = () => Object.assign(new Error('The Cotools host is unavailable. Run npm run setup and reopen the panel.'), { offline: true });

export async function approve(id, allow) {
  const port = approvals.get(id);
  if (!port) throw new Error('This connector request has expired.');
  approvals.delete(id);
  port.postMessage({ type: 'approve', id, allow: allow === true });
}

export function native(request, { signal, onEvent } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    let port, settled = false, text = '';
    const finish = (error, value, disconnected = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      for (const [id, owner] of approvals) if (owner === port) approvals.delete(id);
      if (!disconnected) port?.disconnect();
      if (error) reject(error);
      else resolve(value);
    };
    const abort = () => {
      try { port?.postMessage({ type: 'cancel' }); } catch {}
      finish(signal.reason);
    };
    const long = request.type === 'complete' || request.type === 'signin';
    const timer = setTimeout(() => finish(new Error('The local agent did not answer in time.')), long ? 660_000 : 35_000);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      port = chrome.runtime.connectNative('com.cotools.bridge');
      port.onDisconnect.addListener(() => {
        // Read Chrome's transient lastError without exposing the host path.
        void chrome.runtime.lastError;
        finish(offline(), undefined, true);
      });
      port.onMessage.addListener(event => {
        if (settled) return;
        if (event.type === 'error') return finish(new Error(event.message));
        if (event.type === 'cancelled') return finish(new DOMException('Cancelled', 'AbortError'));
        if (event.type === 'status') return finish(null, event);
        if (event.type === 'result') return finish(null, request.type === 'complete' ? text : event.value);
        if (event.type === 'text') text += event.text;
        if (event.type === 'approve') approvals.set(event.id, port);
        try { onEvent?.(event); } catch (error) { finish(error); }
      });
      port.postMessage(request);
    } catch { finish(offline()); }
  });
}
