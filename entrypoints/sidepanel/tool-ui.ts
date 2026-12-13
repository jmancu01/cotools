// The same packaged module supplies icons and controls to previews and tools.
export async function loadToolUI() {
  if (!("__ui" in globalThis))
    await import(/* @vite-ignore */ new URL("./ui/ui.js", location.href).href);
  return (globalThis as typeof globalThis & { __ui: { icons: object } }).__ui;
}
