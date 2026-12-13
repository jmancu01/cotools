# Verifying Tansy

Run `pnpm test:all` after installing Playwright Chromium. The default suite uses isolated Chrome profiles and no paid model requests.

- `pnpm test` covers CLI transport, session isolation, app registrations, capability grants, concurrent edits, invalid updates, history and folder sync.
- `pnpm test:browser` exercises the browser agent with the real MCP server and fixture CLIs, including migration of colliding legacy IDs, a mixed library restart, permission denial, app checks and undo on both site and SDK apps.
- `pnpm test:tools` exercises the builder, connectors, a local API fixture, the SDK and folder synchronization. Its disposable manifest pregrants Chrome permissions so headless Chrome can exercise all APIs. Tansy still asks for each tool's capabilities.
- `TANSY_TEST_IDLE=1 node tests/e2e.mjs` after a build closes the panel for 35 seconds while two chats wait for connector approval, then verifies that each decision and the queued reply reach the right chat.
- `node tests/sidepanel.mjs` opens Chrome’s side panel with an outdated service worker, reloads the extension and checks that the first message succeeds exactly once. Set `TANSY_PREVIOUS_EXTENSION` to an older unpacked build to exercise an upgrade from that version.
- `pnpm test:ui` checks the UI components, templates and layout stability under delayed loading.

To run installed CLIs against local API fixtures with isolated settings, use the following command.

```sh
TANSY_TEST_CLI="$(command -v claude)" TANSY_TEST_CODEX="$(command -v codex)" pnpm test
```

For an opt-in live Claude generation test that uses your subscription, build first and run `REAL=1 TANSY_TEST_CLI="$(command -v claude)" node tests/e2e.mjs`.

## Manual checks

Use the unmodified build in a clean Chrome profile. Review the native Chrome permission prompt for a tool requesting bookmarks. Deny, retry, allow and revoke access. Check that a stopped tool no longer receives events. Check real account sign-in, any external connectors, Chrome's built-in model availability, the eyedropper and operating-system shortcuts on the target machine.
