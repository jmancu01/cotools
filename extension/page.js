// What the agent gets to know about the tab the user is looking at.

// Runs inside the page. Text and structure only: never what is typed in a field, and no URL query strings.
function outline(limit, target) {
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
  walk(target || document.body, 0);
  return out;
}

// Runs inside the page: lets the user click one element.
async function pick(limit) {
  const { tk } = globalThis.__splodgePick;
  const el = await tk();
  if (!el) return null;
  const one = s => { try { return document.querySelectorAll(s).length === 1; } catch { return false; } };
  let path = '';
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    const part = n.id ? '#' + CSS.escape(n.id) : n.localName + [...n.classList].slice(0, 3).map(c => '.' + CSS.escape(c)).join('')
      + (n.parentElement && [...n.parentElement.children].filter(c => c.localName === n.localName).length > 1 ? `:nth-of-type(${[...n.parentElement.children].filter(c => c.localName === n.localName).indexOf(n) + 1})` : '');
    path = path ? part + ' > ' + path : part;
    if (n.id || one(path)) break;
  }
  const text = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
  return { selector: path, text: text.slice(0, 60) || el.localName, outline: outline(limit, el) };
}

// Runs inside the page: outlines what is under the pointer until a click or Escape.
const chooser = () => {
  globalThis.__splodgePick?.cancel?.();
  const state = globalThis.__splodgePick = {};
  state.tk = () => new Promise(resolve => {
    const box = document.createElement('div'), tip = document.createElement('div');
    box.style.cssText = 'all:initial;position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #111;box-shadow:0 0 0 1.5px #fff;border-radius:8px;display:none';
    tip.style.cssText = 'all:initial;position:fixed;pointer-events:none;z-index:2147483647;left:50%;top:16px;transform:translateX(-50%);background:#111;color:#fff;font:500 13px system-ui;padding:11px 17px;border-radius:99px;box-shadow:0 6px 20px #0004';
    tip.textContent = 'Click what you want to change. Esc to cancel.';
    document.documentElement.append(box, tip);
    const move = e => { const r = e.target.getBoundingClientRect?.(); if (r) Object.assign(box.style, { display: 'block', left: r.left - 2 + 'px', top: r.top - 2 + 'px', width: r.width + 'px', height: r.height + 'px' }); };
    const stop = e => { e.preventDefault(); e.stopImmediatePropagation(); };
    const done = el => { box.remove(); tip.remove(); for (const [t, f] of on) removeEventListener(t, f, true); resolve(el); };
    const on = [['mousemove', move], ['mousedown', stop], ['mouseup', stop], ['click', e => { stop(e); done(e.target); }], ['keydown', e => { if (e.key === 'Escape') { stop(e); done(null); } }]];
    for (const [t, f] of on) addEventListener(t, f, true);
    state.cancel = () => done(null);
  });
};

const inPage = async (tabId, code) => {
  const [r] = await chrome.userScripts.execute({ target: { tabId }, js: [{ code }], world: 'USER_SCRIPT', worldId: 'ts-pagerun' });
  if (r?.error) throw new Error(r.error);
  return r?.result;
};

const fixedTab = Number(new URLSearchParams(location.search).get('tab')); // panel.html?tab=12, for tests
export async function currentPage() {
  const tab = fixedTab ? await chrome.tabs.get(fixedTab).catch(() => null) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab || !/^https?:/.test(tab.url || '') || /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(tab.url)) return null;
  const u = new URL(tab.url);
  return { tabId: tab.id, title: tab.title || u.hostname, host: u.host, url: u.origin + u.pathname };
}
export const readPage = page => inPage(page.tabId, `(${outline})(14000)`);
export const pickOnPage = page => inPage(page.tabId, `${outline};(${chooser})();(${pick})(2500)`);
export const cancelPick = page => inPage(page.tabId, 'globalThis.__splodgePick?.cancel?.()').catch(() => {});
