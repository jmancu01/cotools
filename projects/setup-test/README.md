# Setup test
A scratch project for testing the extension setup, with its own `tools/` folder.

Run these from the repo root.

1. Stop any running bridge: `node bridge/splodge.mjs stop`
2. Start one on this folder and leave it open: `node bridge/splodge.mjs serve projects/setup-test/tools`
3. Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → `extension/`.
4. Paste the welcome page's prompt into Claude Code. `connect` reuses the running bridge, so this folder stays in use.
5. Turn on **Allow User Scripts**, open a website, run **Setup test** from Splodge and press **Test**.
6. `node bridge/splodge.mjs status` should show this folder and the logged click.

If the bridge is stopped, a later `connect` starts it on the root `tools/` folder again, so repeat step 2 first.
