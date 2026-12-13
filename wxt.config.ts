import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "wxt";

// The sandbox, onboarding page and SDK run in separate documents or script
// worlds. Preserve their relative URLs and keep build-only sources private.
const runtimeFiles = [
  "offscreen.html",
  "offscreen.js",
  "frames.js",
  "sandbox.html",
  "sandbox.js",
  "sdk.js",
  "welcome.html",
  "welcome.css",
  "welcome.js",
  "logo.js",
  "sites.js",
  "connect.js",
  "connect.css",
  "kit.js",
  "kit.css",
  "ai.js",
  "parse.js",
  "capabilities.js",
  "native.js",
  "brand.js",
  "host-version.js",
  "installer.js",
  "builtin.js",
  "chat.js",
  "vendor/ai-sdk.js",
  ...["assets", "templates", "ui"].flatMap((dir) =>
    readdirSync("extension/" + dir)
      .filter((name) => !name.startsWith("."))
      .map((name) => dir + "/" + name),
  ),
];

export default defineConfig({
  // The extension to load in Chrome: build/chrome. The connector bundles sit next to it in build/host.
  outDir: "build",
  outDirTemplate: "chrome",
  modules: ["@wxt-dev/module-react"],
  hooks: {
    "build:publicAssets"(_wxt, files) {
      // The connector that onboarding hands to the user. See extension/installer.js.
      for (const [relativeDest, source] of Object.entries({
        "host/main.mjs": "build/host/main.mjs",
        "host/mcp.mjs": "build/host/mcp.mjs",
        "host/install.mjs": "scripts/install.mjs",
      })) {
        files.push({ relativeDest, absoluteSrc: resolve(source) });
      }
      for (const relativeDest of runtimeFiles) {
        files.push({
          relativeDest,
          absoluteSrc: resolve("extension", relativeDest),
        });
      }
    },
  },
  manifest: {
    name: "Tansy",
    description:
      "Inspect and change websites with Claude Code or Codex. Save apps and build tools for pages, the side panel and the background.",
    key: readFileSync("extension-key.txt", "utf8").trim(),
    minimum_chrome_version: "138",
    permissions: [
      "favicon",
      "nativeMessaging",
      "sidePanel",
      "storage",
      "unlimitedStorage",
      "tabs",
      "scripting",
      "userScripts",
      "offscreen",
      "tts",
      "alarms",
      "contextMenus",
      "notifications",
      "declarativeNetRequest",
    ],
    optional_permissions: [
      "tabGroups",
      "bookmarks",
      "history",
      "downloads",
      "cookies",
      "webRequest",
      "webNavigation",
      "sessions",
      "topSites",
      "readingList",
      "idle",
      "power",
      "search",
      "system.cpu",
      "system.memory",
      "system.display",
    ],
    host_permissions: ["<all_urls>"],
    action: { default_title: "Open Tansy" },
    icons: {
      16: "icons/16.png",
      32: "icons/32.png",
      48: "icons/48.png",
      128: "icons/128.png",
    },
    omnibox: { keyword: "ts" },
    commands: Object.fromEntries(
      [1, 2, 3, 4].map((i) => [
        "tool-" + i,
        {
          suggested_key: { default: "Alt+Shift+" + i },
          description: "Tool shortcut " + i,
        },
      ]),
    ),
    sandbox: { pages: ["sandbox.html"] },
    content_security_policy: {
      sandbox:
        "sandbox allow-scripts allow-forms allow-modals allow-popups; script-src 'self' 'unsafe-inline' 'unsafe-eval'; object-src 'none';",
    },
  },
});
