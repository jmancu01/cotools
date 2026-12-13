# Verifying Cotools

Run `npm run test:all` after installing Playwright Chromium. The default suite uses isolated Chrome profiles and no paid model requests.

- `npm test` covers CLI transport, session isolation, app registrations, capability grants, concurrent edits, invalid updates, history and folder sync.
- `npm run test:browser` exercises the browser agent with the real MCP server and fixture CLIs, including a restart with both an app and an HTML tool installed.
- `npm run test:tools` exercises the builder, connectors, a local API fixture, the SDK and folder synchronization. Its disposable manifest pregrants Chrome permissions so headless Chrome can exercise all APIs. Cotools still asks for each tool's capabilities.
- `npm run test:ui` checks the UI components, templates and layout stability under delayed loading.

To run installed CLIs against local API fixtures with isolated settings, use the following command.

```sh
COTOOLS_TEST_CLI="$(command -v claude)" COTOOLS_TEST_CODEX="$(command -v codex)" npm test
```

For an opt-in live Claude generation test that uses your subscription, build first and run `REAL=1 COTOOLS_TEST_CLI="$(command -v claude)" node test/e2e.mjs`.

## Manual checks

Use the unmodified build in a clean Chrome profile. Review the native Chrome permission prompt for a tool requesting bookmarks. Deny, retry, allow and revoke access. Check that a stopped tool no longer receives events. Check real account sign-in, any external connectors, Chrome's built-in model availability, the eyedropper and operating-system shortcuts on the target machine.
