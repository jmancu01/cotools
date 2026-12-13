# Cotools
Change any website by asking. A Chrome side panel that chats with your own Claude Code or Codex, and runs what it writes as part of the browser.

## Install
1. In this folder: `node bridge/cotools.mjs setup` (tells the extension where the connect command is).
2. Chrome → `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose the `extension` folder.
3. The welcome page opens. Copy its prompt into Claude Code or Codex, then turn on **Allow User Scripts** when it asks.
4. Pick something to try, such as hiding YouTube Shorts. The site opens with the prompt ready to send. After that, use it on any website.

## How the connection works
The prompt runs `node bridge/cotools.mjs connect <code>`. That starts a small server on 127.0.0.1 and pairs it with the extension using the one-time code.
Each message runs `claude -p` or `codex exec` on your plan, with their tools and local settings switched off, so they can only return text.
Connectors are off until you switch them on with the plug button under the message box (Claude Code only). Claude then asks you before each call. Tools it writes cannot call connectors.
With the page button on, the text and layout of the open page go along with your message. Typed-in values and URL queries do not.
If you update this folder while it is running, use `node bridge/cotools.mjs restart`.
The server stays on until `node bridge/cotools.mjs stop`, Disconnect in Settings, or a restart. After that, the chat offers to reconnect.
You can use an API key or Chrome's built-in model instead, in Settings.

## Where tools run
- **page**: a card on web pages, or an invisible content script
- **panel**: full UI in the side panel
- **background**: no UI; schedules, menus, shortcuts, browser events

## Limits
An installed extension cannot add to its own manifest, so tools cannot replace the new tab page, add DevTools panels,
use the debugger or proxy APIs, or talk to native apps. Permissions not in `manifest.json` need adding there.

## Safety
A page tool can read the page it runs on and could send it elsewhere. A tool with `pages`, `cookies` or `network`
can reach much more. Read the code of anything you did not write.

## What is in this repo
| Folder | What it is |
|---|---|
| `entrypoints/`, `host/`, `page/`, `shared/`, `tests/` | The browser agent in Cotools' UI: page inspection, element picker, saved apps, Native Messaging. See [its README](docs/cotools-agent.md). |
| `extension/`, `bridge/`, `test/` | The no-build extension that writes single-file HTML tools. Its `kit.css` and `panel.css` are the look for both. Test with `node test/e2e.mjs` and `node test/ui.mjs`. |

The two are still separate extensions.
