import { monitorApps } from "../shared/app-monitor";
import "../extension/ui/ui.js";
import { registerChats } from "../shared/chat/worker";
import { useLocalCommands } from "./sidepanel/tool-store";
import {
  registerToolRuntime,
  chatToolCommand,
} from "../extension/background.js";
import { syncScripts } from "../shared/apps";

export default defineBackground(() => {
  const restoreTools = registerToolRuntime();
  useLocalCommands(chatToolCommand);
  registerChats();
  monitorApps();
  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

  function prepare() {
    // Earlier versions registered restricted content scripts per site.
    void browser.scripting.unregisterContentScripts().catch(console.warn);
    void syncScripts().catch((error) =>
      console.warn("Tansy could not register apps.", error),
    );
    void restoreTools().catch((error: unknown) =>
      console.warn("Tansy could not restore tools.", error),
    );
  }

  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === "install") void browser.tabs.create({ url: "welcome.html" });
    prepare();
  });
  browser.runtime.onStartup.addListener(prepare);
});
