# Where this stands

Rebuilt from the tested prototype. `node test/e2e.mjs` passes (without the real-model prompts, which are behind `REAL=1`).
Setup steps are in `README.md`; the hackathon plan is in `PLAN.md`. Nothing is committed yet.

**Check the hackathon rules on prior code before building on this.**

## Review first
- `extension/background.js`: permission checks and tool lifecycle
- `bridge/toolsmith.mjs`: local server that runs `claude -p`
- `extension/sdk.js`: what a tool can do
- `extension/manifest.json`: the permissions requested

## Still to try
- Anthropic / OpenAI API keys, Chrome's built-in model
- Eyedropper, keyboard shortcuts, address-bar keyword, notification and menu clicks
- Friendlier pairing, and a notice on `chrome://` pages that page tools can't show there
