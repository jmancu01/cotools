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
    if (icon.naturalWidth < 32) return '';
    // With nothing cached Chrome hands out its grey globe. That is not the site's icon.
    const blank = new URL(url);
    blank.searchParams.set('pageUrl', 'https://unknown.invalid/');
    const [found, globe] = await Promise.all([bytes(url), bytes(blank)]);
    return found === globe ? '' : url.href;
  } catch { return ''; }
}

const bytes = async url => new Uint8Array(await (await fetch(url)).arrayBuffer()).join();
