# Cotools

Build the single WXT extension with `npm run build`. Load `.output/chrome-mv3`. The React panel and worker live in `entrypoints/`. Keep the browser agent's MCP session separate from restricted HTML generation. Both use the host in `host/`. The loopback service in `bridge/` only synchronizes HTML files and logs.

## Writing a tool

Save one HTML file in `tools/`. Follow the tool format and SDK in `extension/prompt.js`. Pair the folder in Settings. While `node bridge/cotools.mjs serve` is running, a new file appears in the library. The user starts it with Run and approves any capabilities. Edits to running tools reload automatically within the approved scope.

Use `node bridge/cotools.mjs status` to inspect the folder connection and logs.

## Testing

Use `npm run test:all` with Playwright Chromium installed. The default suite uses temporary profiles and fake agents. See REVIEW.md for opt-in tests.
