// Shows how a tool looks before it runs. Gets markup only, never the tool's script, and can load nothing.
const root = document.getElementById('root');
let ui;
addEventListener('message', ({ source, data }) => {
  if (source !== parent) return;
  if (data.type === 'markup') {
    ui?.stop();
    root.innerHTML = data.markup;
    ui = __ui.mount(root, { theme: data.theme });
  }
  if (data.type === 'theme') ui?.theme(data.theme);
});
// Parts respond; anything that would need the script says so.
root.addEventListener('click', e => {
  const button = e.target.closest('button');
  if (button && !button.dataset.part && !button.matches('[data-open], [data-close], [data-copy], [aria-haspopup], [aria-expanded], [role=radio], [role=tab]')) ui.toast('Press Run to use it', { tone: 'info', id: 'run' });
});
new ResizeObserver(() => parent.postMessage({ type: 'height', height: root.offsetHeight }, '*')).observe(root);
parent.postMessage({ type: 'preview-ready' }, '*');
