# Cotools

Chat with your local Claude Code CLI in the Chrome side panel. Cotools streams replies, lets you stop a turn, and reopens recent Claude Code sessions.

<img src="docs/panel.png" width="330" alt="Cotools side panel with starter prompts and the Claude Code connection indicator">

This first version is chat-only. It cannot inspect tabs, change websites or run generated tools.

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

## How it works

- The toolbar action opens a React side panel built with WXT. The panel owns a [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) port for its lifetime. No listening server is required.
- Setup installs the bundled Node host and a launcher with absolute executable paths in `~/Library/Application Support/Cotools`. It writes a user-level manifest in `~/Library/Application Support/Google/Chrome/NativeMessagingHosts`. The public key in `extension-key.txt` fixes the unpacked extension ID. The host only accepts that origin.
- The bridge starts the official CLI in a dedicated workspace with a fixed argument list and passes prompts via stdin. Restricted mode, disabled built-in tools, strict MCP configuration and disabled slash commands keep this version focused on chat. The bridge sends only version and sign-in status from the CLI's account check.
- Claude Code handles its own credentials and sends chat content to its configured provider. Usage counts against that account. Cotools has no backend, content scripts or site permissions.
- Chrome local storage holds previews of up to 10 chats, with up to 40 messages per chat, and their CLI session IDs. Treat this as local plaintext history. Removing a preview leaves the separate CLI session intact. Cotools cannot restore a session that Claude Code has deleted.

## Development

```sh
npm run typecheck
npm test
npx playwright install chromium --no-shell
npm run test:browser
```

The browser check loads the production extension into a temporary Chrome for Testing profile, opens the side panel document and uses Native Messaging with a test CLI. It checks streaming, cancellation, resume across reloads, errors, history and reconnect.

To test your actual Claude Code executable against a loopback API fixture with an isolated configuration and dummy API key, run the following command.

```sh
COTOOLS_TEST_CLI="$(command -v claude)" npm test
```

Run `npm run build` to rebuild without installing the bridge. Run `node scripts/icons.mjs` to regenerate the PNG icons after editing the SVG.
