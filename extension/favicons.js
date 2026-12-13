// A tool made for one website wears that site's own icon, when the site has one sharp enough for the tile.


// The one site a tool is for, or null when it is for several or all of them.
export function siteOf(matches) {
  const sites = new Set(matches.map(m => {
    const [scheme, , host] = m.split('/');
    const name = host?.replace(/^\*\./, '');
    return !name || name.includes('*') ? null : `${scheme === 'http:' ? 'http' : 'https'}://${name}`;
  }));
  return sites.size === 1 ? [...sites][0] : null;
}

// Only use Chrome's cached icon. Listing a generated tool must never contact its site.
export async function findFavicon(site) {
  const url = new URL(chrome.runtime.getURL('/_favicon/'));
  url.searchParams.set('pageUrl', site + '/');
  url.searchParams.set('size', '64');
  const icon = new Image();
  icon.src = url.href;
  try {
    await icon.decode();
    return icon.naturalWidth >= 32 ? url.href : '';
  } catch { return ''; }
}
