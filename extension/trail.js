// What a reply did before answering: one line that says so, which opens into the steps and the thinking.
import { esc, ic } from './brand.js';
import { markdown } from './md.js';
import { logo } from './logos.js';

// The newest thing it is thinking about, short enough for one line.
export function headline(thought) {
  const newest = thought.trim().split(/\n\s*\n/).at(-1) || '';
  const [first] = newest.replace(/[*#`]+/g, '').split(/(?<=[.!?:])\s|\n/);
  return first.replace(/[.:]$/, '').replace(/^I(?:'|’)m /, '').replace(/^./, c => c.toUpperCase());
}

export const items = ({ read, thought, used = [], wrote }, done) => [
  read && [ic('page'), esc(read)],
  thought && [ic('clock'), `<div data-part="thought">${markdown(thought.trim())}</div>`],
  ...used.map(name => [logo(name), `Used ${esc(name)}`]),
  wrote && [ic('code'), esc(wrote)],
  done && [ic('check'), 'Done']
].filter(Boolean).map(([icon, text]) => `<li>${icon}<div>${text}</div></li>`).join('');

export const reasoning = (label, list, open, live) => `<details data-ui="reasoning" class="trail"${open ? ' open' : ''}${live ? ' data-live' : ''}><summary><span>${esc(label)}</span></summary><ol>${list}</ol></details>`;

export function trail(t, stopped) {
  const done = [t.read && 'Read the page', ...(t.used || []).map(n => `used ${n}`), t.wrote?.toLowerCase()].filter(Boolean).join(', ');
  const thought = `Thought for ${t.seconds}s`;
  const label = stopped ? 'You stopped this reply' : t.thought ? thought : done.replace(/^./, c => c.toUpperCase()) || thought;
  return t.read || t.thought || t.used?.length || t.wrote ? reasoning(label, items(t, !stopped), t.open) : `<p class="step muted">${esc(label)}</p>`;
}
