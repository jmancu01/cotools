# Setup test
A scratch project for testing the extension setup, with its own `tools/` folder.

Run these from the repo root.

1. Stop any running bridge: `node bridge/cotools.mjs stop`
2. Start one on this folder and leave it open: `node bridge/cotools.mjs serve projects/setup-test/tools`
3. Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → `.output/chrome-mv3` after running `npm run build`.
4. In Settings, choose **Connect folder** and run the displayed command in Terminal. `connect` reuses the running bridge, so this folder stays in use.
5. Turn on **Allow User Scripts**, open a website, run **Setup test** from Cotools and press **Test**.
6. `node bridge/cotools.mjs status` should show this folder and the logged click.

If the bridge is stopped, a later `connect` starts it on the root `tools/` folder again, so repeat step 2 first.
