import { siteKey, sitePattern, type Tool } from "./tools";

export async function listTools() {
  const data = await browser.storage.local.get(null);
  return Object.entries(data).flatMap(([key, value]) =>
    key.startsWith("site:") && Array.isArray(value) ? (value as Tool[]) : [],
  );
}
export async function register(pattern: string) {
  const id = "cotools-" + encodeURIComponent(pattern);
  const found = await browser.scripting.getRegisteredContentScripts({
    ids: [id],
  });
  if (!found.length)
    await browser.scripting.registerContentScripts([
      {
        id,
        matches: [pattern],
        js: ["page.js"],
        persistAcrossSessions: true,
        runAt: "document_idle",
      },
    ]);
}
export async function saveTool(tool: Tool) {
  const pattern = sitePattern(tool.origin);
  if (!(await browser.permissions.request({ origins: [pattern] })))
    throw new Error("Access declined. The preview was not saved.");
  await register(pattern);
  const key = siteKey(tool.origin);
  const tools = (await listTools()).filter(
    (t) => t.origin === tool.origin && t.id !== tool.id,
  );
  await browser.storage.local.set({ [key]: [...tools, tool] });
}
export async function removeTool(tool: Tool) {
  const pattern = sitePattern(tool.origin);
  const remaining = (await listTools()).filter((t) => t.id !== tool.id);
  const key = siteKey(tool.origin);
  await browser.storage.local.set({
    [key]: remaining.filter((t) => t.origin === tool.origin),
  });
  await browser.storage.local.remove("hidden:" + tool.id);
  if (!remaining.some((t) => sitePattern(t.origin) === pattern)) {
    const id = "cotools-" + encodeURIComponent(pattern);
    if (
      (await browser.scripting.getRegisteredContentScripts({ ids: [id] }))
        .length
    )
      await browser.scripting.unregisterContentScripts({ ids: [id] });
    await browser.permissions.remove({ origins: [pattern] });
  }
}
