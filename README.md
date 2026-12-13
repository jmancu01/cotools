# Cotools

Chat with your local Claude Code CLI in the Chrome side panel. Cotools streams replies, lets you stop a turn, and reopens recent Claude Code sessions.

<img src="docs/panel.png" width="330" alt="Cotools side panel with starter prompts and the Claude Code connection indicator">

Pick an element or a group, describe a change, then review it on the page. Approved tools run locally on future visits, even with the panel closed and the bridge offline.

<img src="docs/preview.png" width="330" alt="Reviewing a dismiss button and background color for four products">

## Install on macOS

Use Google Chrome 116 or later, Node.js 22.12 or later, npm and a recent [Claude Code CLI](https://code.claude.com/docs/en/setup) with restricted mode. Tested with Claude Code 2.1.346. Check which account the CLI will use before sending a message.

```sh
claude auth status
# If needed, run claude auth login.
npm ci
npm run setup
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked**. Press **Cmd+Shift+G** in the file picker and paste the absolute path ending in `.output/chrome-mv3` printed by setup.
3. Pin **Cotools** and click its toolbar icon. A green dot next to Claude Code means that the local CLI reports a signed-in account. The first prompt will exercise the network connection.

Press **Enter** to send and **Shift+Enter** for a new line. Select **Stop response** to cancel, **New chat** to start fresh or **Chat history** to reopen a session. Closing the panel stops an active turn. Once Claude has issued a session ID, sending another message resumes that conversation.

After code changes, run `npm run setup` again and reload Cotools on the extensions page. Repeat setup if you move or replace your Node.js or Claude executable. If you see **Offline**, check `claude auth status`, rerun setup and click **Reconnect**.

To remove the bridge, run `npm run uninstall:host`. Remove Cotools separately from Chrome. Neither step deletes Claude Code's session files.

## Create a page tool

1. Click the Cotools toolbar icon on a normal HTTP or HTTPS page. Select **Page tools** and **Select an element**. If you switch tabs, click the toolbar icon in the new tab to grant temporary access.
2. Click a highlighted element. Use the up arrow to target a parent, the down arrow to return to the hovered item, or Escape to cancel. Choose similar matches to target a repeating list.
3. Try “Add a Dismiss button to each product and give the cards a pale blue background.” Select **Generate preview**, then **Undo and refine**, **Discard changes**, or **Save on this site**. Saving requests site access.
4. Dismiss a few items and reload. **Show dismissed** lets you restore them. Preview dismissals are temporary. Reopen **Page tools** to edit or remove a saved tool.

The picker works in the top document. Selectors can stop matching after a redesign. Similarity uses repeated DOM structure. Dismissals use local hashes of item identifiers, links or text, so identical items can share dismissal state.

## How it works

- The toolbar action opens a React side panel built with WXT. The panel owns a [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) port for its lifetime. No listening server is required.
- Setup installs the bundled Node host and a launcher with absolute executable paths in `~/Library/Application Support/Cotools`. It writes a user-level manifest in `~/Library/Application Support/Google/Chrome/NativeMessagingHosts`. The public key in `extension-key.txt` fixes the unpacked extension ID. The host only accepts that origin.
- The bridge starts the official CLI in a dedicated workspace with a fixed argument list and passes prompts via stdin. Restricted mode, disabled built-in tools, strict MCP configuration and disabled slash commands restrict generation to text output. The bridge sends only version and sign-in status from the CLI's account check.
- Claude Code handles its own credentials and sends chat content to its configured provider. Usage counts against that account. Cotools has no backend. Generation uses a separate CLI session with the request, tag, match count and previous plan. Page text, selectors and URLs stay in Chrome unless you type them into your request.
- A bundled script applies validated colors, font sizes, bold text, hiding, badges and dismiss buttons. Model output cannot specify scripts, CSS rules, selectors or origins. Chrome grants access per scheme and hostname. The runtime scopes saved tools to the exact origin, including port.
- Chrome local storage holds previews of up to 10 chats, with up to 40 messages per chat, and their CLI session IDs. Treat this as local plaintext history. Removing a preview leaves the separate CLI session intact. Cotools cannot restore a session that Claude Code has deleted.

## Development

```sh
npm run typecheck
npm test
npx playwright install chromium --no-shell
npm run test:browser
```

The browser check loads a copy of the build into a temporary Chrome for Testing profile and grants access to a fixture host to simulate the toolbar click. It uses a test CLI over Native Messaging, simulates permission denial and verifies chat, generation, preview, saving, offline dismissal, restoration, dynamic content, site isolation, editing and removal.

To test your actual Claude Code executable against a loopback API fixture with an isolated configuration and dummy API key, run the following command.

```sh
COTOOLS_TEST_CLI="$(command -v claude)" npm test
```

Run `npm run build` to rebuild without installing the bridge. Run `node scripts/icons.mjs` to regenerate the PNG icons after editing the SVG.
