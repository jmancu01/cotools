// Host side of sandboxed tool frames (used by the side panel and the offscreen page).
const frames = new Map(); // toolId -> {el, token}

export function openFrame(container, id, token, tool, onReady = undefined) {
  closeFrame(id);
  const el = document.createElement('iframe');
  el.src = 'sandbox.html';
  el.allow = 'clipboard-write';
  frames.set(id, { el, token, tool, onReady });
  container.append(el);
  return el;
}

export function closeFrame(id) {
  frames.get(id)?.el.remove();
  frames.delete(id);
}

export const hasFrame = id => frames.has(id);

addEventListener('message', async ({ source, data }) => {
  const entry = [...frames.values()].find(f => f.el.contentWindow === source);
  if (!entry || !data) return;
  if (data.type === 'ready' && !entry.started) {
    entry.started = true;
    source.postMessage({ type: 'run', tool: entry.tool }, '*');
    entry.onReady?.();
  }
  if (data.type === 'rpc' && entry.started) {
    const r = await chrome.runtime.sendMessage({ type: 'rpc', token: entry.token, method: data.method, params: data.params })
      .catch(error => ({ ok: false, error: error.message }));
    if (entry.el.contentWindow !== source) return;
    source.postMessage({ type: 'reply', seq: data.seq, ...r }, '*');
  }
});

chrome.runtime.onMessage.addListener(m => {
  if (m?.to !== 'frames') return;
  const frame = frames.get(m.id);
  if (frame && frame.token === m.token) frame.el.contentWindow.postMessage({ type: 'event', path: m.path, args: m.args }, '*');
});

// A panel can close while other windows stay open. Stop only its own instances.
if (location.pathname !== '/offscreen.html') addEventListener('pagehide', () => {
  for (const { token } of frames.values())
    chrome.runtime.sendMessage({ type: 'rpc', token, method: 'stop' }).catch(() => {});
});
