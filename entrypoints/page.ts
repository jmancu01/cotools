import { defineTheme, defineTool } from "../sdk/index";
import { applyTheme, matchingComponents } from "../page/theme";
import { pick } from "../page/picker";
import { apply } from "../page/runtime";
import {
  channel,
  siteKey,
  type PageCommand,
  type PageEvent,
  type Tool,
} from "../shared/tools";

export default defineUnlistedScript(() => {
  const scope = globalThis as typeof globalThis & { cotoolsLoaded?: boolean };
  if (scope.cotoolsLoaded) return;
  scope.cotoolsLoaded = true;
  const key = siteKey(location.origin);
  let saved: Tool[] = [];
  let preview: Tool | undefined;
  let cleanPick: (() => void) | undefined;
  let cleanup: Array<() => void> = [];
  let revision = 0;
  async function render() {
    const token = ++revision;
    const tools = saved.filter(
      (t) => t.enabled !== false && t.id !== preview?.id,
    );
    if (preview) tools.push(preview);
    const hidden = await browser.storage.local.get(
      tools.map((t) => "hidden:" + t.id),
    );
    if (token !== revision) return;
    cleanup.forEach((fn) => fn());
    cleanup = [];
    for (const tool of tools) {
      if (tool.origin !== location.origin) continue;
      try {
        if (tool.target === null) {
          cleanup.push(applyTheme(defineTheme(tool.plan)));
          continue;
        }
        const plan = defineTool(tool.plan);
        cleanup.push(
          apply(
            { ...tool, plan },
            (hidden["hidden:" + tool.id] as string[]) ?? [],
            tool === preview,
          ),
        );
      } catch (error) {
        if (tool === preview) throw error;
        console.warn("Cotools skipped an invalid saved app.");
      }
    }
  }
  function reset() {
    cleanPick?.();
    cleanPick = undefined;
    if (preview) {
      preview = undefined;
      void render();
    }
  }
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[key]) return;
    saved = (changes[key].newValue as Tool[]) ?? [];
    void render();
  });
  void browser.storage.local.get(key).then((data) => {
    saved = (data[key] as Tool[]) ?? [];
    void render();
  });
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== channel || port.sender?.id !== browser.runtime.id) return;
    function post(message: PageEvent) {
      port.postMessage(message);
    }
    port.onDisconnect.addListener(reset);
    port.onMessage.addListener(async (cmd: PageCommand) => {
      if (cmd.kind !== "preview") reset();
      if (cmd.kind === "pick") {
        cleanPick = pick((selection) =>
          post(
            selection ? { kind: "picked", selection } : { kind: "cancelled" },
          ),
        );
      } else if (cmd.kind === "preview") {
        const previous = preview;
        try {
          if (cmd.tool.origin !== location.origin) throw new Error();
          const matched =
            cmd.tool.target === null
              ? matchingComponents(defineTheme(cmd.tool.plan))
              : undefined;
          const count =
            cmd.tool.target === null
              ? matched!.length
              : document.querySelectorAll(cmd.tool.target.selector).length;
          if (!count || count > 500) throw new Error();
          preview = cmd.tool;
          await render();
          if (preview !== cmd.tool) return;
          post({ kind: "preview", count, matched });
        } catch {
          if (preview === cmd.tool) {
            preview = previous;
            await render();
          }
          post({
            kind: "error",
            message:
              cmd.tool.target === null
                ? "No matching components on this page. Try a different theme."
                : "The selection changed. Pick the element again.",
          });
        }
      }
    });
    post({ kind: "ready", origin: location.origin });
  });
});
