import {
  revise,
  siteKey,
  sitePattern,
  type Tool,
  type Revision,
} from "./tools";

export async function listTools() {
  const data = await browser.storage.local.get(null);
  return Object.entries(data).flatMap(([key, value]) =>
    key.startsWith("site:") && Array.isArray(value) ? (value as Tool[]) : [],
  );
}

const registration = (pattern: string) =>
  "cotools-" + encodeURIComponent(pattern);
export async function register(pattern: string) {
  const id = registration(pattern);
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
async function unregister(pattern: string) {
  const ids = [registration(pattern)];
  if ((await browser.scripting.getRegisteredContentScripts({ ids })).length)
    await browser.scripting.unregisterContentScripts({ ids });
}

// Chrome grants a host pattern (all ports). Saved apps still require the exact origin.
async function grant(pattern: string) {
  if (!(await browser.permissions.request({ origins: [pattern] })))
    throw new Error("Access declined. Nothing was saved.");
}
async function attachOpenTabs(origin: string) {
  const tabs = await browser.tabs.query({ url: sitePattern(origin) });
  await Promise.allSettled(
    tabs
      .filter(
        (t) => t.id !== undefined && t.url && new URL(t.url).origin === origin,
      )
      .map((tab) =>
        browser.scripting.executeScript({
          target: { tabId: tab.id! },
          files: ["/page.js"],
        }),
      ),
  );
}
type Change =
  | { kind: "save" | "remove" }
  | { kind: "toggle"; enabled: boolean }
  | { kind: "restore"; revision: Revision };
export async function changeTool(tool: Tool, change: Change) {
  const pattern = sitePattern(tool.origin);
  const activate =
    change.kind === "save" || (change.kind === "toggle" && change.enabled);
  if (activate) await grant(pattern);
  await navigator.locks.request("cotools-sites", async () => {
    const all = await listTools();
    const site = all.filter((t) => t.origin === tool.origin);
    const current = site.find((t) => t.id === tool.id);
    if (
      (!current && (change.kind !== "save" || tool.version)) ||
      (current && (current.version ?? 1) !== (tool.version ?? 1))
    )
      throw new Error("This app changed. Reopen My Apps and try again.");
    let updated: Tool | undefined;
    switch (change.kind) {
      case "save":
        updated = revise(current, { ...tool, enabled: true });
        break;
      case "toggle":
        updated = { ...current!, enabled: change.enabled };
        break;
      case "restore":
        updated = revise(current, { ...current!, ...change.revision });
        break;
      case "remove":
        break;
    }
    if (activate) await register(pattern);
    const remaining = site.filter((t) => t.id !== tool.id);
    if (updated) {
      // Pausing an app must not reorder the remaining cascade or move its switch.
      if (change.kind === "toggle")
        remaining.splice(site.indexOf(current!), 0, updated);
      else remaining.push(updated);
    }
    await browser.storage.local.set({ [siteKey(tool.origin)]: remaining });
    if (!updated) await browser.storage.local.remove("hidden:" + tool.id);
    if (
      !remaining.length &&
      !all.some(
        (t) => t.origin !== tool.origin && sitePattern(t.origin) === pattern,
      )
    ) {
      await unregister(pattern);
      await browser.permissions.remove({ origins: [pattern] });
    }
  });
  if (activate) await attachOpenTabs(tool.origin);
}
export const saveTool = (tool: Tool) => changeTool(tool, { kind: "save" });

// Revocation must also remove styles from already-loaded documents.
export async function revokeSite(pattern: string, external = false) {
  await navigator.locks.request("cotools-sites", async () => {
    if (
      external &&
      (await browser.permissions.contains({ origins: [pattern] }))
    )
      return;
    const updates: Record<string, Tool[]> = {};
    for (const tool of await listTools()) {
      if (sitePattern(tool.origin) === pattern)
        (updates[siteKey(tool.origin)] ??= []).push({
          ...tool,
          enabled: false,
        });
    }
    await browser.storage.local.set(updates);
    await unregister(pattern);
    if (!external) await browser.permissions.remove({ origins: [pattern] });
  });
}
