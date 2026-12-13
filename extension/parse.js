import { CAPABILITIES } from './capabilities.js';

const META = /<!--\s*toolsmith\s*(\{[\s\S]*?\})\s*-->/;
// A drawing the agent made for its tool. Only plain shapes: it goes into the panel's own page.
const ART = /^(\s*<(path|circle|rect)(\s+(d|cx|cy|r|x|y|width|height|rx)=(["'])[-\d\s.,a-zA-Z]*\5)+\s*\/>)+\s*$/;
const SCRIPT = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;

export function parseTool(html) {
  const m = html.match(META);
  if (!m) throw new Error('Missing the <!-- toolsmith {...} --> header.');
  let meta;
  try { meta = JSON.parse(m[1]); } catch (e) { throw new Error('Header is not valid JSON: ' + e.message); }
  if (!meta.name) throw new Error('Header needs a "name".');
  const surface = meta.surface || 'page';
  if (!['page', 'panel', 'background'].includes(surface)) throw new Error(`Unknown surface "${surface}".`);
  const capabilities = meta.capabilities || [];
  const unknown = capabilities.filter(c => !Object.hasOwn(CAPABILITIES, c));
  if (unknown.length) throw new Error('Unknown capabilities: ' + unknown.join(', '));
  const code = [...html.matchAll(SCRIPT)].map(s => s[1]).join('\n;\n');
  const markup = html.replace(META, '').replace(SCRIPT, '')
    .replace(/<!doctype[^>]*>|<\/?(html|head|body)\b[^>]*>|<meta\b[^>]*>|<title>[\s\S]*?<\/title>/gi, '').trim();
  return {
    name: String(meta.name).slice(0, 60),
    description: String(meta.description || ''),
    icon: typeof meta.icon === 'string' ? meta.icon : '',
    art: typeof meta.art === 'string' && meta.art.length <= 800 && ART.test(meta.art) ? meta.art : '',
    surface, capabilities, code, markup,
    matches: meta.matches?.length ? meta.matches : ['<all_urls>'],
    runAt: ['document_start', 'document_end', 'document_idle'].includes(meta.runAt) ? meta.runAt : 'document_idle',
    ui: meta.ui !== false,
    theme: meta.theme // checked where it is used: __ui.cleanTheme
  };
}
