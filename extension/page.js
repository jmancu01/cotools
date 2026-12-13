// What the agent gets to know about the tab the user is looking at.

// Runs inside the page. Text and structure only: never what is typed in a field, and no URL query strings.
function outline(limit, expectedURL) {
  if (location.origin + location.pathname !== expectedURL) throw new Error('The page changed. Try again.');
  const skip = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'link', 'meta', 'br', 'canvas', 'video', 'audio']);
  const cut = (s, n) => (s = s.replace(/\s+/g, ' ').trim()).length > n ? s.slice(0, n) + '…' : s;
  const name = el => el.localName + (el.id ? '#' + el.id : '') + [...el.classList].slice(0, 5).map(c => '.' + c).join('');
  const label = el => {
    let s = name(el);
    for (const a of ['role', 'aria-label', 'data-testid', 'type', 'href', 'alt']) {
      const v = el.getAttribute(a);
      if (v && !/^(data|javascript):/.test(v)) s += `[${a}="${cut(a === 'href' ? v.split(/[?#]/)[0] : v, 60)}"]`;
    }
    const text = el.localName === 'textarea' || el.isContentEditable ? '' : cut([...el.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(' '), 90);
    return text ? `${s} "${text}"` : s;
  };
  let out = '', full = false;
  const walk = (el, depth) => {
    if (full || skip.has(el.localName) || el.id === 'toolsmith-dock' || el.type === 'hidden') return;
    const line = ' '.repeat(Math.min(depth, 14)) + label(el) + '\n';
    if (out.length + line.length > limit) { full = true; out += '…(cut)\n'; return; }
    out += line;
    if (el.isContentEditable) return;
    const seen = {};
    for (const c of el.children) {
      const n = seen[name(c)] = (seen[name(c)] || 0) + 1;
      if (n <= 6) walk(c, depth + 1);
    }
    const more = Object.entries(seen).filter(([, n]) => n > 6).map(([k, n]) => `${n - 6} more ${k}`);
    if (more.length && !full) out += ' '.repeat(Math.min(depth + 1, 14)) + `…${more.join(', ')}\n`;
  };
  walk(document.body, 0);
  return out;
}

const inPage = async (tabId, code) => {
  const [r] = await chrome.userScripts.execute({ target: { tabId }, js: [{ code }], world: 'USER_SCRIPT', worldId: 'ts-pagerun' });
  if (r?.error) throw new Error(r.error);
  return r?.result;
};

export async function currentPage(windowId) {
  const tab = (await chrome.tabs.query({ active: true, windowId }))[0];
  if (!tab || !/^https?:/.test(tab.url || '') || /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(tab.url)) return null;
  const u = new URL(tab.url);
  return { tabId: tab.id, title: tab.title || u.hostname, host: u.host, url: u.origin + u.pathname };
}
export const readPage = page => inPage(page.tabId, `(${outline})(14000, ${JSON.stringify(page.url)})`);
