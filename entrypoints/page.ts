import { pick } from "../page/picker";
import { apply } from "../page/runtime";
import {
  channel,
  siteKey,
  parsePlan,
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
    const tools = preview
      ? [...saved.filter((t) => t.id !== preview?.id), preview]
      : saved;
    const hidden = await browser.storage.local.get(
      tools.map((t) => "hidden:" + t.id),
    );
    if (token !== revision) return;
    cleanup.forEach((fn) => fn());
    cleanup = [];
    for (const tool of tools) {
      if (tool.origin !== location.origin) continue;
      const plan = parsePlan(JSON.stringify(tool.plan));
      cleanup.push(
        apply(
          { ...tool, plan },
          (hidden["hidden:" + tool.id] as string[]) ?? [],
          tool === preview,
        ),
      );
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
      reset();
      if (cmd.kind === "pick") {
        cleanPick = pick((selection) =>
          post(
            selection ? { kind: "picked", selection } : { kind: "cancelled" },
          ),
        );
      } else if (cmd.kind === "preview") {
        try {
          if (cmd.tool.origin !== location.origin) throw new Error();
          const count = document.querySelectorAll(
            cmd.tool.target.selector,
          ).length;
          if (!count || count > 500) throw new Error();
          preview = cmd.tool;
          await render();
          post({ kind: "preview", count });
        } catch {
          reset();
          post({
            kind: "error",
            message: "The selection changed. Pick the element again.",
          });
        }
      }
    });
    post({ kind: "ready", origin: location.origin });
  });
});
