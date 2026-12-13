# Cotools

Build a theme for a whole site or a tool for one part of a page from the Chrome side panel. Preview the change, approve it, and Chrome runs it on future visits even when the local bridge is offline. Use Claude Code or Codex to generate and revise apps.

<img src="docs/panel.png" width="300" alt="Cotools side panel with theme and selection shortcuts"> <img src="docs/apps.png" width="300" alt="My Apps with Twitter Retro and a second app on the same site">

## Install on macOS

Use Google Chrome 116 or later, Node.js 22.12 or later, npm and at least one local CLI. Cotools was tested with Claude Code 2.1.346 and Codex CLI 0.177.4. Check the account in Terminal with `claude auth status` or `codex login status`. If needed, run `claude auth login` or `codex login`.

```sh
npm ci
npm run setup
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked**. Press **Cmd+Shift+G** in the file picker and paste the absolute path ending in `.output/chrome-mv3` printed by setup.
3. Pin **Cotools** and click its toolbar icon on the page you want to change. Clicking the toolbar icon grants [temporary access to that tab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab). Opening the side panel from Chrome’s menu alone may leave the tab inaccessible.
4. Choose the provider below the chat box. A green dot means that the CLI reports a signed-in account. The first prompt exercises the network connection.

After code changes, run `npm run setup` again and reload Cotools on the extensions page. Refresh any open pages you customized. Repeat setup if you move or replace Node.js or either CLI. If the panel says **Offline**, check the selected CLI's sign-in state, rerun setup and click **Reconnect**.

To remove the bridge, run `npm run uninstall:host`. Remove Cotools separately from Chrome. Both CLIs keep their own session files.

## Try Twitter Retro

1. Open `https://x.com/home` and click the Cotools toolbar icon. Leave **Build** selected in the main message box.
2. Type “Give Twitter its 2012 look. Use a light blue header, classic typography, rounded buttons and a bird icon. Hide Grok and Premium promotions.” Press Enter. To try the bundled version offline, choose **Design a site theme** and **Preview Twitter Retro**.
3. Review the live page and the short summary in the panel. Enter a follow-up such as “Make the header darker” under **What else should change?** The previous preview stays visible until the revised theme is ready. Canceling generation keeps the previous preview. **Discard changes** restores the saved appearance.
4. Check the app name, select **Save on this site** and grant access. Close the panel and reload the site.

**Build** sends your request to the selected provider and applies the validated response as a temporary preview. The panel summarizes the changes locally. **Ask** is for plain-language questions and keeps its own chat history. Switching back to **Build** starts a new design. Use **My Apps** to edit a saved design.

Themes use a set of named components and validated CSS properties. Changes apply to matching elements as the site loads more content. A site redesign can change which elements match. The bundled theme is a visual customization of X. It does not restore old Twitter features.

## Create a page tool

<img src="docs/preview.png" width="300" alt="Reviewing a dismiss button and background color for four products">

1. Click the toolbar icon on a regular HTTP or HTTPS page. Choose **Select an element**. After switching tabs, click the toolbar icon again on the new tab.
2. Click a highlighted element. Use the up arrow to target a parent, the down arrow to return to the hovered item, or Escape to cancel. Choose similar matches to target a repeating list.
3. Try “Add a Dismiss button to each product and give the cards a pale blue background.” Select **Generate preview**, then **Save on this site**.
4. Dismiss a few items and reload. **Show dismissed** lets you restore them. Preview dismissals are temporary.

The picker works in the top document. Similarity uses repeated DOM structure. Dismissals use local hashes of item identifiers, links or text, so identical items can share dismissal state.

## Manage apps and chats

- **My Apps** groups apps by site. Use the switch to pause or enable one app. **Revoke access** pauses all apps on a site and removes the optional host grant. Enabling an app requests access again. Other paused apps stay off.
- Open the matching site and choose **Edit** to describe a revision. Saving replaces the current version and enables the app. **Versions** keeps the latest ten versions including the current one. Restoring makes a new version and preserves the app's on/off state. Deleting an app removes its history and local dismissal data.
- In **Ask** mode, **New chat** starts fresh. Press Enter to send or Shift+Enter for a new line. Use **Stop response** to cancel. Closing the panel stops the active turn. Claude streams text while Codex returns the final answer at the end of the turn.
- Switching providers starts a new chat. **Chat history** reopens a conversation with its original provider. Once the CLI has issued a session ID, sending another message resumes that conversation.

## How it works

- Setup installs the Node host and launcher in `~/Library/Application Support/Cotools` and a user-level manifest in `~/Library/Application Support/Google/Chrome/NativeMessagingHosts`. The public key in `extension-key.txt` fixes the unpacked extension ID. The host only accepts that extension origin. [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) requires no listening server.
- The bridge starts each CLI in a dedicated workspace with a fixed argument list. Claude runs in restricted mode with tools disabled. Codex runs read-only with user configuration, shell tools, hooks, plugins and web search disabled. The account check returns only provider, version and sign-in status.
- Each CLI manages credentials and sends prompts to its configured provider. Usage counts against that account. Generation uses a fresh session with your request and previous plan. Selection tools also send the tag and match count. Page text, selectors and URLs stay in Chrome unless you include them in your request.
- The [local SDK](docs/sdk.md) validates styles and actions before preview and again at runtime. Only bundled code can choose selectors, attach styles or render controls. Chrome grants site access per scheme and hostname. Each app runs on its exact origin, including port.
- Chrome local storage holds apps, previous versions, dismissal keys and previews of up to ten chats with up to 40 messages each and their CLI session IDs. Treat these as local plaintext. Removing a chat preview keeps the separate CLI session.

## Development

```sh
npm run typecheck
npm test
npx playwright install chromium --no-shell
npm run test:browser
```

The [roadmap](docs/roadmap.md) includes the Twitter Retro acceptance scenario. The browser test uses a temporary Chromium profile, test CLIs, and locally served fixtures. It intercepts requests to X, simulates toolbar grants, denial and host permission removal, and restarts Chromium with the bridge uninstalled. It does not access a live X account.

To exercise installed CLI binaries against loopback API fixtures with isolated configuration, set the corresponding environment variables.

```sh
COTOOLS_TEST_CLI="$(command -v claude)" COTOOLS_TEST_CODEX="$(command -v codex)" npm test
```

Run `npm run build` to rebuild without installing the bridge. Run `node scripts/icons.mjs` to regenerate the PNG icons after editing the SVG.
