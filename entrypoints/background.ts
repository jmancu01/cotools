import { registerToolRuntime } from "../extension/background.js";
import { syncScripts } from "../shared/apps";

export default defineBackground(() => {
  const restoreTools = registerToolRuntime();
  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

  function prepare() {
    // Earlier versions registered restricted content scripts per site.
    void browser.scripting.unregisterContentScripts().catch(console.warn);
    void syncScripts().catch((error) =>
      console.warn("Cotools could not register apps.", error),
    );
    void restoreTools().catch((error: unknown) =>
      console.warn("Cotools could not restore tools.", error),
    );
  }

  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === "install") void browser.tabs.create({ url: "welcome.html" });
    prepare();
  });
  browser.runtime.onStartup.addListener(prepare);
});
