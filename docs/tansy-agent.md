# Tansy browser agent

Choose **Browser** in the [Tansy side panel](../README.md) to use the full local agent.

Chat with Claude Code or Codex from Chrome's side panel to look at, understand and change any site. The agent sees the active tab, inspects and runs JavaScript in it, checks its work with screenshots and observed changes and saves site customizations automatically as an app that Chrome runs on every visit.

<img src="panel.png" width="300" alt="The agent looks at the page, runs JavaScript, saves an app and verifies it"> <img src="apps.png" width="300" alt="An app with its chats">

## Install on macOS

Use Google Chrome 138 or later, Node.js 22.12 or later, pnpm and at least one local CLI. Tansy was tested with Claude Code 2.1.346 and Codex CLI 0.177.4. Check the account in Terminal with `claude auth status` or `codex login status`. If needed, run `claude auth login` or `codex login`.

```sh
pnpm install
pnpm run setup
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked**. Press **Cmd+Shift+G** in the file picker and paste the absolute path ending in `.output/chrome-mv3` printed by setup.
3. Open the Tansy **Details** page and turn on **Allow User Scripts**. Tansy uses it to run code on pages and to keep your apps.
4. Pin Tansy and click its toolbar icon to open the side panel. Choose Claude Code or Codex in the model menu under the message box. It says Offline when the CLI reports no signed-in account.

If `~/.claude/settings.json` has an `allowedMcpServers` list, add `{"serverName": "tansy"}` to it. Otherwise Claude Code blocks the browser tools. Setup prints a warning when the entry is missing.

After code changes, run `pnpm run setup` again and reload Tansy on the extensions page. To remove the bridge, run `pnpm uninstall:host`.

## Use it

- **Chat.** Ask anything about the page or describe a change, for example “Hide YouTube Shorts on every visit.” The agent takes a screenshot, inspects the page, applies the change and takes another screenshot to verify it. Ask for a preview to try a customization temporarily.
- **Select.** Click **+** under the message box, then **Pick something on the page**, and point at something on the page. Hover shows the element, its size and how many similar elements exist; ↑ and ↓ pick the parent or child, Esc cancels, and the selecting click never reaches the page. Each selection becomes a chip. **+N** applies your message to every similar element, hovering a chip outlines the element again, and the agent receives the selectors with your message.
- **Investigate a site.** Ask how something works or how to rebuild it. The agent clicks through it while recording exactly what changes, reports observed behavior, hypotheses and unknowns, and can check a rebuilt version against the original. See [Inspect and replicate a site's behavior](inspection.md).
- **Undo an edit.** Use Undo in the app or its chat to restore the previous code and features without a model call. Redo swaps them back. Each edit replaces the previous backup. Pausing the app leaves both versions intact.
- **Remove a feature.** Open a matching page with the app enabled. Choose Remove with AI in Apps or describe the change in chat. The agent edits the current code, preserves the other features and supplies a check for the reloaded page. A failed check leaves both saved versions intact. Existing apps gain feature labels on their next code edit.
- **Apps.** In the menu at the top left. Lists your apps with a switch to turn each one on or off. Styles change immediately in open tabs. Script changes apply when the page reloads.
- **An app's chats.** Open an app to see the chats that built it, continue one, or start **New chat about this app** to change it. The agent reads the app's code and updates it in place. **Code** shows the saved CSS and JavaScript.
- **Chat history**, in the same menu, reopens any chat with the CLI that created it. Switching CLIs starts a new chat.

## How it works

- Setup installs a Node host in `~/Library/Application Support/Tansy` and registers it with Chrome through [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging). The host only accepts the Tansy extension origin.
- For each Browser message the host starts the selected CLI without permission prompts: Claude Code with `--dangerously-skip-permissions`, Codex with `--dangerously-bypass-approvals-and-sandbox`. Both keep their normal tools, configuration and MCP servers, and also get the `tansy` MCP server.
- The `tansy` MCP server relays tool calls through a private Unix socket to the host and over Native Messaging to the side panel, which runs them in the tab selected at send time.
  - `screenshot` captures the target only while it is visible.
  - `list_controls` lists visible buttons, links, tabs, disclosures and inputs with their state and selectors.
  - `inspect` describes one element: selector, box, visibility, attributes, state, styles, text, similar elements and subtree.
  - `observe` clicks or runs JavaScript, waits for the page to settle and reports what changed: visibility, attributes, added and removed elements, text, request counts and URL. `compare_to` checks that another implementation changes the same things.
  - `run_js` runs JavaScript in the page with [`chrome.userScripts.execute`](https://developer.chrome.com/docs/extensions/reference/api/userScripts), either isolated from or alongside the page's own scripts.
  - `navigate` opens a URL, goes back or forward, or reloads.
  - `list_apps`, `save_app` and `delete_app` manage apps.
- The inspection tools and the picker live in `inspector.js`, which the side panel injects into the same user script world as `run_js`. The picker's overlay sits in a closed shadow root so page styles cannot reach it.
- An app is CSS, injected at `document_start`, plus optional JavaScript that runs at the chosen time. Chrome registers both as user scripts for the app's match patterns, so apps run on future visits without the bridge or a model call.
- Chrome local storage keeps apps and chats with their CLI session IDs. Each CLI keeps its own session files.

## Development

```sh
pnpm typecheck
pnpm test
pnpm exec playwright install chromium --no-shell
pnpm test:browser
# or, with the installed Google Chrome and no download
TANSY_CHROME=1 pnpm test:browser
```

The browser test loads the extension in a temporary Chromium profile, turns on user scripts, and uses test CLIs that call the real MCP server. It covers screenshots, JavaScript in both worlds, syntax errors, saving and verifying an app, listing controls, inspecting, observing a flow and verifying a replica, the picker, app switches and chats, a restart without the bridge, and Codex.

To check the installed CLIs against loopback API fixtures with isolated configuration, set the corresponding environment variables.

```sh
TANSY_TEST_CLI="$(command -v claude)" TANSY_TEST_CODEX="$(command -v codex)" pnpm test
```

Run `pnpm build` to rebuild without installing the bridge. Run `node scripts/icons.mjs` to regenerate the PNG icons after editing the SVG.
