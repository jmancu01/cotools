# Cotools (folder name: toolsmith)
Chrome extension (`extension/`, no build step) that runs single-file HTML tools, plus a CLI bridge (`bridge/`).

## Writing a tool
Save one `.html` file in `tools/`. The format and the APIs a tool can use are defined in `extension/prompt.js`; follow it exactly.
While `node bridge/cotools.mjs serve` is running, the file appears in the extension within seconds, and saving a running tool reloads it.
A tool runs only after the user presses Run (and allows its capabilities).
`node bridge/cotools.mjs status` shows whether the extension is connected and what tools have logged.

## Testing
`node test/e2e.mjs` uses a throwaway headless Chrome and a fake agent (`test/fake-agent.mjs`). `REAL=1` uses the real Claude Code for the chat instead (uses the subscription).
