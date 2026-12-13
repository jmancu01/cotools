// Connector logos by the name shown. Kept between visits, so a chat can show one before the + menu has been opened.
import { esc } from './brand.js';

export const logos = {};
// A letter stands in when there is no logo, or it does not load.
export const logo = name => `<i data-ui="logo" aria-hidden="true" data-letter="${esc(name.charAt(0).toUpperCase())}">${logos[name] ? `<img src="${esc(logos[name])}" alt="">` : ''}</i>`;
addEventListener('error', e => { if (e.target.matches?.('[data-ui=logo] > img')) e.target.remove(); }, true);
