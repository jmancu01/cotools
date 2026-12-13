# Tansy

One Chrome extension for inspecting websites, saving changes and building browser tools. Open the side panel and choose a mode above the conversation.

- **Browser** uses Claude Code or Codex with the Tansy MCP server. Ask about the current page, select an element, or customize a site. Customizations save automatically. Open **Menu → Apps** to undo an edit or remove a feature with AI.
- **Build tool** creates a single HTML tool for a website, the side panel or the background. Review its preview and code before pressing **Run**. Find saved tools and templates in **Menu → Tools**.

Both modes use the same history. Reopening a chat restores its mode and account. A browser chat can resume its CLI session. Builder prompts have a separate conversation and never reuse that session.

## Install or update on macOS

Use Chrome 138 or later, Node.js 22.12 or later and a signed-in Claude Code or Codex CLI on your PATH.

```sh
pnpm install
pnpm run setup
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select `.output/chrome-mv3`. If you already loaded this build, use **Reload** on its existing card to retain apps and chats.
3. In Tansy **Details**, enable **Allow User Scripts**. Pin Tansy and open its side panel.
4. Select an account or model under the message box. **Menu → Settings** also lets you manage accounts and reopen setup.

Run `pnpm run setup` again after updating, then reload Tansy in Chrome. The command builds the extension and installs the matching local host. Remove that host with `pnpm uninstall:host`.

The new native host is `com.tansy.bridge` and the MCP server is `tansy`. If you use a Claude MCP allowlist, include `tansy`. The previous Cotools host can stay installed during the transition.

The extension keeps the original browser agent's ID. An older unpacked extension loaded from `extension/` has separate Chrome storage. Save copies of any HTML you need from its Code view before removing it. Files in a synced folder can be paired again. The unified build does not import another extension's chats, keys or approvals.

For just the builder, `pnpm build` works without installing the host. Configure an Anthropic or OpenAI-compatible API key, or select Chrome's built-in model when available. Keys are stored in the local Chrome profile. API calls may incur charges.

## Access and execution

**Browser has full local CLI access.** Its original automation flags bypass CLI permission prompts and allow local tools, files and configured MCP servers. Use it only on trusted tasks and pages. A turn targets the tab selected at send time. See [Browser agent](docs/tansy-agent.md) for details.

Build tool uses restricted generation with Vercel AI SDK streaming. With page context enabled it can include the page's text, structure and selected elements. The outline excludes typed field values and URL query strings. Turn off the page chip to omit new page context. Claude connectors start off and require approval. Read-only calls may be allowed for the current chat.

A running page tool can read matching websites. Review its scope and code. Tansy checks declared capabilities per tool and requests optional Chrome permissions when necessary. Editing a running tool reloads it if its scope and permissions still fit. Broader access stops it for review. Saved apps and page tools can run without the local host.

## Optional HTML folder sync

In **Settings → Local tools folder**, choose **Connect folder** and run the displayed command from this repository. The one-time code pairs a loopback service for HTML files and logs. Chat and account discovery use Chrome Native Messaging independently.

Use `node bridge/tansy.mjs status` to inspect sync and `node bridge/tansy.mjs stop` to stop it. To use another folder, run `node bridge/tansy.mjs serve path/to/tools` before pairing. See [the setup test](projects/setup-test/README.md).

## Development

```sh
pnpm exec playwright install chromium --no-shell
pnpm test:all
```

The test suite builds the extension, checks types, exercises native messaging and runs browser, builder, UI and layout tests in temporary profiles. See [verification notes](REVIEW.md) for manual checks and optional installed-CLI tests.

WXT builds one manifest from `wxt.config.ts`, one worker from `entrypoints/background.ts` and one React panel from `entrypoints/sidepanel/`. The `extension/` directory contains the HTML runtime, SDK, onboarding, styles and templates. It is source code for that build.
