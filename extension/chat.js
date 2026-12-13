// A conversation, held the AI SDK's way: UI messages made of parts, streamed into the saved chat.
import { AbstractChat, isToolUIPart } from './vendor/ai-sdk.js';

// The saved chat is the state, so what is on screen and what is kept can't drift apart.
class State {
  status = 'ready';
  error = undefined;
  constructor(record, changed) { this.record = record; this.changed = changed; }
  get messages() { return this.record.messages; }
  set messages(all) { this.record.messages = all; this.changed(); }
  pushMessage = message => { this.record.messages.push(message); this.changed(); };
  popMessage = () => { this.record.messages.pop(); this.changed(); };
  replaceMessage = (i, message) => { this.record.messages[i] = structuredClone(message); this.changed(); };
  snapshot = thing => structuredClone(thing);
}

export class Chat extends AbstractChat {
  constructor(record, transport, changed) {
    super({ id: record.id, state: new State(record, changed), transport });
  }
}

export const message = (role, text, metadata) => ({ id: crypto.randomUUID(), role, parts: [{ type: 'text', text }], metadata });
export const failure = (text, { offline, fix } = {}) => ({ id: crypto.randomUUID(), role: 'assistant', parts: [{ type: 'data-error', data: { text, offline, fix } }] });
export const textOf = m => m.parts.filter(p => p.type === 'text').map(p => p.text).join('');
export const thoughtOf = m => m.parts.filter(p => p.type === 'reasoning').map(p => p.text).join('\n\n');
export const errorOf = m => m.parts.find(p => p.type === 'data-error')?.data;
export const callsOf = m => m.parts.filter(isToolUIPart);

// History goes along as plain text. Only the current code and the current page are sent in full.
export function turns(messages, { tool, page } = {}) {
  const all = messages.filter(m => !errorOf(m) || errorOf(m).fix);
  return all.map((m, i) => {
    const error = errorOf(m), meta = m.metadata || {}, text = error ? error.text : textOf(m);
    if (m.role === 'assistant') return { role: 'assistant', content: text + (meta.toolId ? `\n[You wrote the tool "${meta.name}"]` : '') };
    if (i < all.length - 1) return { role: 'user', content: text };
    const picked = meta.pickedDetail;
    const extra = [
      tool && `<current_tool>\n${tool.html}\n</current_tool>`,
      page && `<page url="${page.url}" title="${page.title.replace(/"/g, "'")}">\n${page.outline}</page>`,
      picked && `<picked selector="${picked.selector.replace(/"/g, "'")}">\n${picked.outline}</picked>`
    ].filter(Boolean);
    return { role: 'user', content: [...extra, text].join('\n\n') };
  });
}

// Chats saved before messages had parts.
export const upgrade = chat => ({ ...chat, messages: chat.messages.map(m => {
  if (m.parts) return m;
  if (m.error) return failure(m.text, m);
  if (m.role === 'user') return message('user', m.text, { picked: m.picked, pickedDetail: m.pickedDetail });
  const { thought, ...trail } = m.trail || {};
  const next = message('assistant', m.text, { toolId: m.toolId, name: m.name, stopped: m.stopped, step: m.step, trail: m.trail && trail });
  if (thought) next.parts.unshift({ type: 'reasoning', text: thought });
  return next;
}) });
