import { esc } from './brand.js';

// Just enough Markdown for chat replies. Everything is escaped first, and links stay plain text.
const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
export function markdown(text) {
  return text.split(/(```[\s\S]*?(?:```|$))/).map(chunk => {
    if (chunk.startsWith('```')) return `<pre>${esc(chunk.replace(/^```.*\n?|```$/g, ''))}</pre>`;
    return chunk.split(/\n\s*\n/).filter(b => b.trim()).map(block => {
      const lines = block.trim().split('\n');
      if (lines.every(l => /^\s*([-*]|\d+\.)\s/.test(l))) {
        const tag = /^\s*\d/.test(lines[0]) ? 'ol' : 'ul';
        return `<${tag}>${lines.map(l => `<li>${inline(l.replace(/^\s*([-*]|\d+\.)\s+/, ''))}</li>`).join('')}</${tag}>`;
      }
      const heading = lines.length === 1 && lines[0].match(/^#{1,4}\s+(.*)/);
      return heading ? `<p><strong>${inline(heading[1])}</strong></p>` : `<p>${lines.map(inline).join('<br>')}</p>`;
    }).join('');
  }).join('');
}
