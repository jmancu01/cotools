import { listTools, register, revokeSite } from "../shared/sites";
import { sitePattern } from "../shared/tools";
export default defineBackground(() => {
  // Early installs persisted Chrome's built-in panel toggle. It consumes the
  // toolbar click before onClicked can receive the temporary activeTab grant.
  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  browser.action.onClicked.addListener((tab) => {
    void browser.sidePanel.open({ windowId: tab.windowId });
  });
  browser.permissions.onRemoved.addListener(async ({ origins }) => {
    if (!origins?.length) return;
    for (const pattern of new Set(
      (await listTools()).map((tool) => sitePattern(tool.origin)),
    ))
      await revokeSite(pattern, true);
  });
  // Dynamic registrations may be cleared when the unpacked extension is updated.
  browser.runtime.onInstalled.addListener(async () => {
    const patterns = new Set(
      (await listTools())
        .filter((tool) => tool.enabled !== false)
        .map((tool) => sitePattern(tool.origin)),
    );
    for (const pattern of patterns) {
      if (await browser.permissions.contains({ origins: [pattern] }))
        await register(pattern);
    }
  });
});
