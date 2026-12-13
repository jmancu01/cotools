import { listTools, register } from "../shared/sites";
import { sitePattern } from "../shared/tools";
export default defineBackground(() => {
  browser.action.onClicked.addListener((tab) => {
    void browser.sidePanel.open({ windowId: tab.windowId });
  });
  // Dynamic registrations may be cleared when the unpacked extension is updated.
  browser.runtime.onInstalled.addListener(async () => {
    const patterns = new Set(
      (await listTools()).map((tool) => sitePattern(tool.origin)),
    );
    for (const pattern of patterns) {
      if (await browser.permissions.contains({ origins: [pattern] }))
        await register(pattern);
    }
  });
});
