import { readFileSync } from "node:fs";
import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "Cotools",
    description:
      "Design site themes and page tools with Claude Code or Codex. Save them in Chrome and run them locally on future visits.",
    key: readFileSync("extension-key.txt", "utf8").trim(),
    minimum_chrome_version: "116",
    permissions: [
      "nativeMessaging",
      "sidePanel",
      "storage",
      "scripting",
      "activeTab",
    ],
    optional_host_permissions: ["https://*/*", "http://*/*"],
    action: { default_title: "Open Cotools" },
    icons: {
      16: "icons/16.png",
      32: "icons/32.png",
      48: "icons/48.png",
      128: "icons/128.png",
    },
  },
});
