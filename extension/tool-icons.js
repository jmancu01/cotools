// The icon a tool names in its header ("icon":"clock"), drawn on the same 24px grid and line weight.
import { svg } from './brand.js';

const PATHS = {
  alert: '<path d="M12 4 2.800 19.500h18.400zM12 10v4.500M12 17v.01"/>',
  bell: '<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15zM10 21h4"/>',
  bookmark: '<path d="M6.500 4h11v16L12 16l-5.500 4z"/>',
  calculator: '<rect x="5" y="3.500" width="14" height="17" rx="2.500"/><path d="M8.500 7.500h7M8.500 12v.01M12 12v.01M15.500 12v.01M8.500 16v.01M12 16v.01M15.500 16v.01"/>',
  calendar: '<rect x="4" y="5.500" width="16" height="14.500" rx="2.500"/><path d="M4 10h16M8.500 3.500v4M15.500 3.500v4"/>',
  chart: '<path d="M5 20v-7M12 20V4M19 20v-10"/>',
  clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>',
  code: '<path d="m8 7.500-5 4.500 5 4.500M16 7.500l5 4.500-5 4.500"/>',
  color: '<path d="M12 3.500s6.500 6.500 6.500 11a6.500 6.500 0 0 1-13 0c0-4.500 6.500-11 6.500-11zM9 14.500a3 3 0 0 0 3 3"/>',
  copy: '<rect x="8.500" y="8.500" width="12" height="12" rx="2.500"/><path d="M15.500 5.500a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2"/>',
  download: '<path d="M12 4v11M7 10.500l5 5 5-5M5 20h14"/>',
  edit: '<path d="M15.500 5 19 8.500 8.500 19 4 20l1-4.500z"/>',
  eye: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>',
  'eye-off': '<path d="m4 4 16 16M9.500 5.800A9 9 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a16 16 0 0 1-2.800 3.500M6.300 7.500A15 15 0 0 0 2.500 12S6 18.500 12 18.500a9 9 0 0 0 4-.9"/>',
  filter: '<path d="M4 6.500h16M7 12h10M10 17.500h4"/>',
  globe: '<circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c4.500 5 4.500 12 0 17M12 3.500c-4.500 5-4.500 12 0 17"/>',
  image: '<rect x="3.500" y="4.500" width="17" height="15" rx="2.500"/><circle cx="8.500" cy="9.500" r="1.500"/><path d="m4 17 5-4 3.500 3 3-2.500 5 4"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>',
  list: '<path d="M9 6.500h11M9 12h11M9 17.500h11M4.500 6.500v.01M4.500 12v.01M4.500 17.500v.01"/>',
  mail: '<rect x="3.500" y="5.500" width="17" height="13" rx="2.500"/><path d="m4.500 7.500 7.500 6 7.500-6"/>',
  money: '<circle cx="12" cy="12" r="8.500"/><path d="M14.800 9.400c-.4-1-1.500-1.500-2.800-1.500-1.600 0-2.800.8-2.800 2s1 1.800 2.800 2.100 2.800.9 2.800 2.100-1.200 2-2.800 2c-1.300 0-2.400-.5-2.800-1.500M12 6.300v11.400"/>',
  moon: '<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z"/>',
  page: '<rect x="3.500" y="4.500" width="17" height="15" rx="2.500"/><path d="M3.500 9h17"/>',
  panel: '<rect x="3.500" y="4.500" width="17" height="15" rx="2.500"/><path d="M14.500 4.500v15"/>',
  play: '<path d="M7.500 5v14l11-7z"/>',
  search: '<circle cx="11" cy="11" r="6.500"/><path d="m16 16 4.500 4.500"/>',
  shield: '<path d="M12 3.500 5 6v5.500c0 4.300 2.900 7.500 7 9 4.100-1.500 7-4.700 7-9V6zM9 12l2.200 2.200L15 10.200"/>',
  spark: '<path d="M12 3.500c.8 5 3.500 7.700 8.500 8.500-5 .8-7.700 3.500-8.500 8.500-.8-5-3.500-7.700-8.500-8.500 5-.8 7.700-3.500 8.500-8.500z"/>',
  tabs: '<rect x="3.500" y="8.500" width="13" height="11.500" rx="2.500"/><path d="M7.500 5.500A2 2 0 0 1 9.500 4h8.500a2.500 2.500 0 0 1 2.500 2.500V14a2 2 0 0 1-1.500 2"/>',
  text: '<path d="M5 6.500V5h14v1.500M12 5v14M9.500 19h5"/>',
  user: '<circle cx="12" cy="8.500" r="4"/><path d="M4.500 20c1-4 4-5.500 7.500-5.500s6.500 1.500 7.500 5.500"/>',
};
export const TOOL_ICONS = Object.keys(PATHS);
// A tool that names none gets the icon of where it runs.
const BY_SURFACE = { page: 'page', panel: 'panel', background: 'clock' };
export const toolIcon = (name, surface = 'page', size = 18, art = '') => svg(art || PATHS[Object.hasOwn(PATHS, name) ? name : BY_SURFACE[surface]], size, 1.6);
