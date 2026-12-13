import { readFileSync } from "node:fs";
import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "Cotools",
    description:
      "Chat with your local Claude Code installation from the Chrome side panel.",
    key: readFileSync("extension-key.txt", "utf8").trim(),
    minimum_chrome_version: "116",
    permissions: ["nativeMessaging", "sidePanel", "storage"],
    action: { default_title: "Open Cotools" },
    icons: {
      16: "icons/16.png",
      32: "icons/32.png",
      48: "icons/48.png",
      128: "icons/128.png",
    },
  },
});
