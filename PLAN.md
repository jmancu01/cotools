# Toolsmith: hackathon plan

Describe a browser tool in chat, and it runs as part of Chrome. No new extension per idea.

**Check first:** do the hackathon rules allow prior code or only prior planning? This file is a plan only.

## Feasibility (proven with a prototype, Chrome 159)

- Chat prompt → Claude Code writes one HTML file → it runs on web pages. Also worked in the user's own Chrome.
- Editing by follow-up prompt, live, worked.
- Tools running on pages, in the side panel and in the background all worked.
- Real `chrome.*` calls through a permission-checked bridge worked: tabs, windows, bookmarks, history, downloads,
  cookies, notifications, alarms, context menus, request blocking, and more.
- Not tried: Anthropic/OpenAI API keys, Chrome's built-in model, eyedropper, keyboard shortcuts, address-bar
  keyword, clicks on notifications and menu items, Chrome Web Store review.

## Pitch

"Every small annoyance in your browser is one sentence away from a fix."

## Demo script (about 2 minutes)

1. Open a normal website. Type "make a colour picker" in the side panel. Run it, pick a colour.
2. Follow up: "also keep my last five colours". It updates in place.
3. "Convert the prices on this page to euros." Shows the permission prompt for network access.
4. "Remind me to stretch every 30 minutes." A background tool; close the panel to show it survives.
5. In a terminal, ask Claude Code to change a tool and save the file. The page updates on its own.

Have the tools from steps 1 to 4 saved already, in case generation is slow or the Wi-Fi fails.

## Architecture

| Piece | Job |
|---|---|
| Side panel | Chat, saved tools, templates, settings, permission prompt |
| Service worker | Tool storage, run/stop, permission-checked `chrome.*` calls, event forwarding |
| `chrome.userScripts` | Injects page tools; one isolated world per tool |
| Sandboxed iframe | Runs panel tools (in the side panel) and background tools (in an offscreen document) |
| CLI bridge | Local server: watches a tools folder, runs `claude -p` for chat prompts |

**Tool format:** one HTML file. A JSON header comment (name, description, surface, capabilities, URL matches),
then markup, style and script. The script gets `root` (its own UI), `chrome` (proxied) and `tk` (helpers:
storage, fetch, toast, copy, pick colour, pick element, run code in a page).

**Generation:** a system prompt that states the format, every API available, and what is impossible.
Run `claude -p` with tools and local settings switched off, so it can only return text.

## Build order

Each step ends in something you can demo.

1. **One hardcoded page tool.** Manifest, side panel, `userScripts.register` plus `execute`, floating card, stop.
2. **Chat to tool.** CLI bridge with pairing code, system prompt, save to library, Run and Code buttons.
3. **Capabilities.** Message bridge, `chrome` proxy, approval prompt. Start with storage, network, tabs.
4. **Edit and fix.** Follow-up prompts on the current tool; "Fix it" button that sends the error back.
5. **Panel and background surfaces.** Sandbox page, offscreen document, events, alarms.
6. **Polish.** Templates, live reload from the folder, more capabilities.

If time runs short, stop after step 4.

## Traps already found

- "Allow User Scripts" must be switched on per extension, then the extension reloaded. Show a warning when off.
- Messaging must be enabled with `configureWorld` for **each** `worldId`, not just the default world.
- A shared script file is injected only once per page, even across worlds. Inline the runtime into each tool.
- Page tools cannot appear on `chrome://` pages, including the New Tab page. Say so in the UI: it confused a real user.
- User-script messages arrive on `runtime.onUserScriptMessage`. Identify each tool with a private random token.
- Check syntax in the sandbox before injecting, or a broken tool fails silently.
- Models write `tk.log("text")`; do not make the first argument a log level.
- The pairing code is easy to lose from the clipboard. Make pairing friendlier than pasting it.
- Automated tests: branded Chrome ignores `--load-extension`; use `--remote-debugging-pipe` with
  `--enable-unsafe-extension-debugging` and `Extensions.loadUnpacked`, in a temporary profile.

## Security rules

- Nothing runs until the user presses Run; sensitive capabilities need a named approval.
- Tools never get the extension's storage (API keys) or the bridge.
- The bridge listens on 127.0.0.1 only, requires the pairing code, checks the Host header and sends no CORS headers.
- Be honest with judges: a page tool can read its page and could send it out, whatever it declared.

## Shipping

- Loading unpacked is enough for the demo.
- Web Store is a risk: rules on remote code may reject AI-written code in the sandbox. User scripts are the
  intended route for user-supplied page code. Read the current policy before promising a store release.
- Broad permissions slow review. For a store version, make most of them optional.
- An extension cannot change its own manifest: no new tab replacement, DevTools panels or native apps at runtime.

## Before the event

- Chrome installed in Applications (not run from the installer disk), Claude Code signed in, Node available.
- Test the venue plan: hotspot as a backup, demo tools pre-saved.
