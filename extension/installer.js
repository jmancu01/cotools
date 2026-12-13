// The connector ships inside the extension, so installing it needs no repository or package manager.
// Chrome cannot run it: the page saves one script and the user runs it in Terminal.
const files = { 'build/host/main.mjs': 'host/main.mjs', 'build/host/mcp.mjs': 'host/mcp.mjs', 'scripts/install.mjs': 'host/install.mjs' };
const END = 'TANSY_FILE_END';

const write = (path, text) => `cat > "$dir/${path}" <<'${END}'\n${text.replace(/\n?$/, '\n')}${END}\n`;

export async function buildInstaller() {
  const parts = await Promise.all(Object.entries(files).map(async ([path, source]) => {
    const response = await fetch(chrome.runtime.getURL(source));
    if (!response.ok) throw new Error('This build of Tansy is missing its connector.');
    return write(path, await response.text());
  }));
  const script = `#!/bin/sh
# Installs the Tansy connector for this copy of the extension.
set -eu
PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null 2>&1; then
  echo "Tansy needs Node.js 22 or later. Install it from https://nodejs.org and run this again." >&2
  exit 1
fi
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  echo "Tansy needs Node.js 22 or later. Yours is $(node --version)." >&2
  exit 1
fi
# The real path: the installer compares it with its own module URL.
dir=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$dir"' EXIT
mkdir -p "$dir/build/host" "$dir/scripts"
` + write('extension-key.txt', chrome.runtime.getManifest().key) + parts.join('') + `node "$dir/scripts/install.mjs"
echo "Done. Go back to the Tansy tab."
`;
  // Named by content, so an older download is never the one that runs.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(script));
  const hash = [...new Uint8Array(digest)].slice(0, 4).map(n => n.toString(16).padStart(2, '0')).join('');
  return { name: `tansy-connect-${hash}.sh`, script };
}

export function saveInstaller({ name, script }) {
  const url = URL.createObjectURL(new Blob([script], { type: 'text/x-shellscript' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
