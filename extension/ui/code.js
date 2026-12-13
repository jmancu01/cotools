// Just enough colour for a single-file tool: comments, strings, tags, keywords and numbers.
const TOKEN = /(<!--[\s\S]*?(?:-->|$)|\/\*[\s\S]*?(?:\*\/|$)|(?<![:\\'"])\/\/.*)|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(<\/?[a-zA-Z][\w-]*|\/?>)|\b(const|let|var|function|return|if|else|for|of|in|new|await|async|class|try|catch|throw|true|false|null|undefined)\b|\b(\d+(?:\.\d+)?(?:px|ms|s|em|rem|%)?)\b/g;
const KIND = ['note', 'str', 'tag', 'key', 'num'];
const esc = s => s.replace(/[&<>]/g, c => `&#${c.charCodeAt(0)};`);
export function highlight(code) {
  let out = '', at = 0;
  for (const m of code.matchAll(TOKEN)) {
    const kind = KIND[m.slice(1).findIndex(g => g !== undefined)];
    out += `${esc(code.slice(at, m.index))}<span data-t="${kind}">${esc(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  return out + esc(code.slice(at));
}
