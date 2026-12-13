import { syncScripts } from "../shared/apps";

export default defineBackground(() => {
  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  async function prepare() {
    // Earlier versions registered restricted content scripts per site.
    await browser.scripting.unregisterContentScripts().catch(() => {});
    await syncScripts().catch((error) =>
      console.warn("Cotools could not register apps.", error),
    );
  }
  browser.runtime.onInstalled.addListener(prepare);
  browser.runtime.onStartup.addListener(prepare);
});
