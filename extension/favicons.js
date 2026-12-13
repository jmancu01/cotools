// A tool made for one website wears that site's own icon, when the site has one sharp enough for the tile.
const SIZE = 64, SMALLEST = 32;

// The one site a tool is for, or null when it is for several or all of them.
export function siteOf(matches) {
  const sites = new Set(matches.map(m => {
    const [scheme, , host] = m.split('/');
    const name = host?.replace(/^\*\./, '');
    return !name || name.includes('*') ? null : `${scheme === 'http:' ? 'http' : 'https'}://${name}`;
  }));
  return sites.size === 1 ? [...sites][0] : null;
}

const get = url => fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(6000) });

// What the home page declares, best first.
async function declared(site) {
  try {
    const res = await get(site + '/');
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const rank = l => /apple-touch/i.test(l.rel) ? 1000 : /svg/i.test(l.type + l.getAttribute('href')) ? 900 : parseInt(l.getAttribute('sizes')) || 0;
    return [...doc.querySelectorAll('link[rel~="icon" i], link[rel~="apple-touch-icon" i]')].filter(l => l.getAttribute('href'))
      .sort((a, b) => rank(b) - rank(a)).map(l => new URL(l.getAttribute('href'), res.url).href);
  } catch { return []; }
}

// The image as a small PNG, or '' if it is missing or too small to look good.
async function read(url) {
  let src;
  try {
    const res = await get(url);
    if (!res.ok) return '';
    const blob = await res.blob(), img = new Image();
    img.src = src = URL.createObjectURL(blob);
    await img.decode();
    const vector = blob.type.includes('svg'), w = img.naturalWidth || SIZE, h = img.naturalHeight || SIZE;
    if (!vector && Math.min(w, h) < SMALLEST) return '';
    const canvas = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE }), k = SIZE / Math.max(w, h);
    canvas.getContext('2d').drawImage(img, (SIZE - w * k) / 2, (SIZE - h * k) / 2, w * k, h * k);
    return canvas.toDataURL();
  } catch { return ''; }
  finally { if (src) URL.revokeObjectURL(src); }
}

export async function findFavicon(site) {
  for (const url of new Set([...await declared(site), site + '/apple-touch-icon.png', site + '/favicon.ico'])) {
    const found = await read(url);
    if (found) return found;
  }
  return '';
}
