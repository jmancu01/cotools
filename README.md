# Tansy

## Windows setup

[Install from a ZIP](#start-with-the-extension) or [build from source](#build-or-update-from-source-on-macos-or-windows).

## Instalación

Para macOS con Chrome 138 o posterior.

**1. Prepara tu Mac.** Necesitas Git, Node.js 22.12 o posterior, pnpm y [Claude Code](https://code.claude.com/docs/en/setup) o Codex. Si te falta Git, Node.js o pnpm, instálalos con [Homebrew](https://brew.sh/es/):

```sh
brew install git node pnpm
```

Abre `claude` o `codex` una vez e inicia sesión antes de seguir.

**2. Descarga e instala Tansy.** En la carpeta donde quieras guardarlo, ejecuta:

```sh
git clone https://github.com/jmancu01/cotools.git tansy
cd tansy
pnpm install
pnpm run setup
```

Al terminar, la última línea muestra `Load unpacked from …/tansy/build/chrome`. Copia esa ruta.

**3. Carga la extensión en Chrome.**

1. Abre `chrome://extensions` y activa **Developer mode** (Modo de desarrollador).
2. Haz clic en **Load unpacked** (Cargar descomprimida), presiona **⌘⇧G**, pega la ruta, presiona Return y haz clic en **Select** (Seleccionar).
3. En la tarjeta de Tansy, abre **Details** (Detalles) y activa **Allow User Scripts**.
4. Fija Tansy en la barra de Chrome, abre su panel lateral y elige tu cuenta o un modelo.

No muevas ni borres la carpeta `tansy`: Chrome carga la extensión desde ahí.

**Para actualizar,** ejecuta esto en la carpeta `tansy` y luego haz clic en **Reload** (Volver a cargar) en la tarjeta de Tansy:

```sh
git pull && pnpm install && pnpm run setup
```

## About Tansy

Use one chat to inspect a website, change it or build an app for the page, side panel or background. With Claude Code or Codex, you can do all three in the same conversation.

Choose **New chat** while a reply is running to work in parallel in one Chrome window. The **Menu** shows activity, approvals and queued messages. Switching back to a web tab brings up the last chat you sent a message from on that tab while the background session is active. You can also select any chat manually.

With Claude Code or Codex, the browser agent can inspect and interact with its target tab in the background. Screenshots require the target to be visible. If you switch tabs, the current reply keeps its target and a new message uses the tab selected when you send it. For independent work, use separate tabs. Two chats targeting the same tab share that page.

Press **Enter** during a reply to queue another message in that chat. Each message keeps its attachments and target tab. Replies run in order within each chat. Drag to reorder messages or use **Alt + ↑/↓** on a row. Press **↑** in an empty composer to edit the last queued message. **Cmd/Ctrl + Enter** stops the current reply and sends your draft immediately. **Stop response** affects only that chat.

You can close the panel after sending. Keep Chrome and any target tabs open. The toolbar badge shows the number of running chats or **!** when a chat needs approval. Reopen the panel to answer. Provider timeouts still apply.

Stopping or failing a reply pauses its queue. If Chrome exits or the background process restarts, Tansy marks unfinished replies as interrupted and leaves pending messages paused. Check any changes already made before retrying. Use **Resume queue** to continue or remove individual messages.

Open **Menu → Apps** to find saved apps and templates. Select an app to see its code, version and chats. **Undo** and **Redo** swap the current and previous revision without a model call. Running state and permission grants stay separate from revision history.

- Site customizations save automatically for the current host. Tansy asks before expanding a change to other hosts or allowing access to the site’s own JavaScript. Ask for a temporary preview to try a change first. Use **Remove with AI** to remove one feature.
- HTML apps have a preview and their own permissions. Review the code before choosing **Run** or **Open**. Synced files stay under folder control. Editing a synced app in chat creates a local copy with its own versions.

## Start with the extension

Load the prebuilt `build/chrome` folder in Chrome 138 or later using **Developer mode → Load unpacked**. Choose **Browse apps and templates** for ready-made apps. To change websites, turn on **Allow User Scripts** in the extension details.

To use a ZIP, extract it to a permanent folder and load the folder containing `manifest.json`. For an update, replace the files in that folder and click **Reload** on the existing extension card.

For the full browser agent, install Claude Code or Codex and choose **Connect Claude Code or Codex**.

- **Windows** — Install [Node.js 22 or later](https://nodejs.org/en/download) and the Windows CLI on your PATH. A CLI installed only in WSL is unavailable to Windows Chrome. Open a new PowerShell window as your normal user.
- **macOS** — Open Terminal. The installer reuses Node.js 22+ or downloads a private, checksum-verified copy from nodejs.org for Apple Silicon or Intel.

Click **Copy agent setup**, paste the command into the shell and press Enter. The first click also saves an installer to Downloads. Your agent verifies the file and runs it. Keep the setup tab open and approve the installation when prompted. To install directly, use the command under **Set up without an agent**. In Chrome, open Tansy’s details and enable **Allow User Scripts**.

On Windows, the connector stores its runtime in `%LOCALAPPDATA%\Tansy` and registers with Chrome for the current user. To remove it, close Tansy and run the downloaded installer again with `--uninstall` using Node.js.

## Build or update from source on macOS or Windows

Use Chrome 138 or later, Node.js 22.12 or later and a signed-in Claude Code or Codex CLI on your PATH.

```sh
pnpm install
pnpm run setup
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select `build/chrome` (not `extension/`, which only holds source files). If you already loaded this build, use **Reload** on its existing card to retain apps and chats.
3. In Tansy **Details**, enable **Allow User Scripts**. Pin Tansy and open its side panel.
4. Select an account or model under the message box. **Menu → Settings** also lets you manage accounts and reopen setup.

Run `pnpm run setup` again after updating, then reload Tansy in Chrome. If the panel cannot connect to a previous background version, finish any active work, copy unsent drafts, click **Reload Tansy** and reopen the panel. The command builds the extension and installs the matching local host. Remove that host with `pnpm uninstall:host`.

The new native host is `com.tansy.bridge` and the MCP server is `tansy`. If you use a Claude MCP allowlist, include `tansy`.

**Storage upgrade.** On first use in the same Chrome profile, Tansy combines the old `apps` and `tools` collections into one versioned catalog. It preserves IDs, chat links, prior versions, approvals and app data. The old collections are removed after the new catalog is saved. Earlier builds cannot read this layout. Keep the existing extension installed when updating.

The extension keeps the original browser agent's ID. An older unpacked extension loaded from `extension/` has separate Chrome storage. Save copies of any HTML you need from its Code view before removing it. Files in a synced folder can be paired again. The unified build does not import another extension's chats, keys or approvals.

For HTML apps only, `pnpm build` works without installing the host. Configure a Vercel AI Gateway, Anthropic or OpenAI-compatible API key. Keys are stored in the local Chrome profile. API calls may incur charges.

## Access and execution

**Claude Code and Codex have full local access by default.** Their automation flags bypass CLI permission prompts and allow local tools, files and configured MCP servers. Use it only on trusted tasks and pages. A turn targets the tab selected at send time. See [Browser agent](docs/tansy-agent.md) for details.

Chats on a Claude Code or Codex account run the full agent. API keys and Chrome's model always use restricted generation: they build HTML apps without local commands or direct browser control. Reopening a chat restores its account and access level. Restricted chats never reuse a full CLI session.

Attach images by pasting, dropping them on the panel, or with **+ → Add images**.

Restricted generation uses Vercel AI SDK streaming. With page context enabled it can include the page's text, structure and selected elements. The outline excludes typed field values and URL query strings. Turn off the page chip to omit new page context. Claude connectors start off and require approval. Read-only calls may be allowed for the current chat.

Page apps can read matching websites. Review their scope and code. Tansy checks declared SDK capabilities per app and requests optional Chrome permissions when necessary. Editing a running SDK app reloads it if its scope and permissions still fit. Broader access stops it for review, including after undo or redo. Saved page apps can run without the local host.

**Check now** runs site feature checks or checks an SDK app’s syntax, runtime state and permission requirements. It never starts a stopped app. Verify interactions separately.

## Optional HTML folder sync

The folder setting is hidden by default. In the side panel's console run `localStorage.folder = 1`, then in **Settings** choose **Connect folder** and run the displayed command from this repository. The one-time code pairs a loopback service for HTML files and logs. Chat and account discovery use Chrome Native Messaging independently.

Use `node bridge/tansy.mjs status` to inspect sync and `node bridge/tansy.mjs stop` to stop it. To use another folder, run `node bridge/tansy.mjs serve path/to/tools` before pairing.

## Development

```sh
pnpm exec playwright install chromium --no-shell
pnpm test:all
```

The test suite builds the extension, checks types, exercises native messaging and runs browser, builder, UI and layout tests in temporary profiles. See [verification notes](REVIEW.md) for manual checks and optional installed-CLI tests.

WXT builds one manifest from `wxt.config.ts`, one worker from `entrypoints/background.ts` and one React panel from `entrypoints/sidepanel/`. The `extension/` directory contains the HTML runtime, SDK, onboarding, styles and templates. It is source code for that build.
