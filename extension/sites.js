// What to suggest first on a site, and the examples on the welcome page. `notes` go to the agent: big sites load late and
// have long pages, so what matters is often missing from the outline it gets.
import { svg } from './brand.js';

const youtube = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24"><path fill="#f03" d="M23.500 6.190a3.020 3.020 0 0 0-2.120-2.140C19.500 3.550 12 3.550 12 3.550s-7.500 0-9.380.5A3.020 3.020 0 0 0 .5 6.190C0 8.070 0 12 0 12s0 3.930.5 5.810a3.020 3.020 0 0 0 2.120 2.140c1.880.5 9.380.5 9.380.5s7.500 0 9.380-.5a3.020 3.020 0 0 0 2.120-2.140C24 15.930 24 12 24 12s0-3.930-.5-5.810z"/><path fill="#fff" d="M9.550 15.570V8.430L15.820 12z"/></svg>';
const shield = svg('<path d="M12 3.500 5 6v5.500c0 4.300 2.900 7.500 7 9 4.100-1.500 7-4.700 7-9V6z"/><path d="m9 12 2.200 2.200L15 10.200"/>');
const clock = svg('<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>');

const SITES = [
  { host: 'youtube.com', ask: 'Hide YouTube Shorts',
    notes: `YouTube changes pages without reloading, so use a <style> element, not one-time removal. Match "https://www.youtube.com/*".
Shorts appear as: ytd-rich-shelf-renderer[is-shorts] with its ytd-rich-section-renderer (home), ytd-reel-shelf-renderer and grid-shelf-view-model:has(a[href^="/shorts/"]) (search, watch page), ytd-video-renderer:has(a[href^="/shorts/"]) (search results), ytd-guide-entry-renderer:has(a[title="Shorts"]) and ytd-mini-guide-entry-renderer:has(a[title="Shorts"]) (menu), yt-tab-shape[tab-title="Shorts"] (channels).
Comments: ytd-comments#comments. Suggestions beside a video: #related. Promoted: ytd-ad-slot-renderer, ytd-rich-item-renderer:has(ytd-ad-slot-renderer), #masthead-ad.` },
  { host: 'instagram.com', ask: 'Hide Reels on Instagram' },
  { host: 'linkedin.com', ask: 'Hide promoted posts in my feed' },
  { host: 'reddit.com', ask: 'Hide promoted posts' }
];
const siteFor = host => SITES.find(s => host === s.host || host?.endsWith('.' + s.host));

export const firstAsk = host => siteFor(host)?.ask || 'Hide the ads and sponsored items on this page';
export const siteNotes = host => { const notes = siteFor(host)?.notes; return notes ? `\n\nAbout the site the user is on:\n${notes}` : ''; };

// The first one is also where onboarding goes when nothing was picked.
export const WELCOME = [
  { icon: youtube, ask: 'Hide YouTube Shorts', url: 'https://www.youtube.com/' },
  { icon: shield, ask: 'Block ads on every website', url: 'https://www.speedtest.net/' },
  { icon: clock, ask: 'Remind me to stretch every 30 minutes', url: 'https://www.google.com/' }
];
