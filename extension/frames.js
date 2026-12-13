// Host side of sandboxed tool frames (used by the side panel and the offscreen page).
const frames = new Map(); // toolId -> {el, token}

export function openFrame(container, id, token, tool) {
  closeFrame(id);
  const el = document.createElement('iframe');
  el.src = 'sandbox.html';
  el.allow = 'clipboard-write';
  frames.set(id, { el, token, tool });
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
  if (!entry) return;
  if (data.type === 'ready') source.postMessage({ type: 'run', tool: entry.tool }, '*');
  if (data.type === 'rpc') {
    const r = await chrome.runtime.sendMessage({ type: 'rpc', token: entry.token, method: data.method, params: data.params });
    source.postMessage({ type: 'reply', seq: data.seq, ...r }, '*');
  }
});

chrome.runtime.onMessage.addListener(m => {
  if (m.to === 'frames') frames.get(m.id)?.el.contentWindow.postMessage({ type: 'event', path: m.path, args: m.args }, '*');
});
