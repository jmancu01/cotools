import { readFileSync } from "node:fs";
import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "Cotools",
    description:
      "Chat with Claude Code or Codex to see and change any site. Keep the changes you like as apps that run on every visit.",
    key: readFileSync("extension-key.txt", "utf8").trim(),
    minimum_chrome_version: "135",
    permissions: [
      "nativeMessaging",
      "sidePanel",
      "storage",
      "unlimitedStorage",
      "tabs",
      "scripting",
      "userScripts",
    ],
    host_permissions: ["<all_urls>"],
    action: { default_title: "Open Cotools" },
    icons: {
      16: "icons/16.png",
      32: "icons/32.png",
      48: "icons/48.png",
      128: "icons/128.png",
    },
  },
});
