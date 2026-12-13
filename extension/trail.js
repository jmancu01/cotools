// What a reply did before answering: one line that says so, which opens into the steps and the thinking.
import { I, esc } from './kit.js';
import { markdown } from './md.js';
import { logo } from './logos.js';

// Shown beside the mark while Claude works, a new one every few seconds.
export const WORDS = ['Pondering', 'Noodling', 'Percolating', 'Tinkering', 'Mulling', 'Simmering', 'Puzzling', 'Brewing', 'Sketching', 'Whittling', 'Conjuring', 'Untangling'];

// The newest thing it is thinking about, short enough for one line.
export function headline(thought) {
  const newest = thought.trim().split(/\n\s*\n/).at(-1) || '';
  const [first] = newest.replace(/[*#`]+/g, '').split(/(?<=[.!?:])\s|\n/);
  return first.replace(/[.:]$/, '').replace(/^I(?:'|’)m /, '').replace(/^./, c => c.toUpperCase());
}

export const items = ({ read, thought, used = [], wrote }, done) => [
  read && [I.page, esc(read)],
  thought && [I.clock, `<div class="thought">${markdown(thought.trim())}</div>`],
  ...used.map(name => [logo(name), `Used ${esc(name)}`]),
  wrote && [I.code, esc(wrote)],
  done && [I.check, 'Done']
].filter(Boolean).map(([icon, text]) => `<li><i>${icon}</i><div>${text}</div></li>`).join('');

export const trailShell = (label, list, open) => `<div class="trail"${open ? ' data-open' : ''}>
  <button type="button" class="step" data-trail aria-expanded="${!!open}"><span>${esc(label)}</span>${I.right}</button>
  <div class="fold${open ? ' open' : ''}"><div><ol>${list}</ol></div></div></div>`;

export function trail(t, stopped) {
  const done = [t.read && 'Read the page', ...(t.used || []).map(n => `used ${n}`), t.wrote?.toLowerCase()].filter(Boolean).join(', ');
  const label = stopped ? 'You stopped this reply' : t.thought ? `Thought for ${t.seconds}s` : done.replace(/^./, c => c.toUpperCase()) || `Thought for ${t.seconds}s`;
  const list = items(t, !stopped);
  return t.read || t.thought || t.used?.length || t.wrote ? trailShell(label, list, t.open) : `<p class="step">${esc(label)}</p>`;
}
