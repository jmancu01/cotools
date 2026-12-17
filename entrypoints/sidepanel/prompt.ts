import { referenceContext, type Reference } from "../../shared/chat/references";
import { appKey, type CatalogApp } from "../../shared/catalog";
import { describePicks, type Picked } from "../../shared/inspection";

export { systemPrompt } from "../../shared/agent-prompt";

type Tab = { url?: string; title?: string };
export function contextBlock(
  tab: Tab | undefined,
  app: CatalogApp | undefined,
  picks: Picked[] = [],
  references?: Reference[],
) {
  const lines = [
    tab?.url
      ? "Target tab at send time: " +
        tab.url +
        " — " +
        JSON.stringify(tab.title ?? "")
      : "Target tab at send time: unknown",
  ];
  if (app) {
    const details =
      app.kind === "site"
        ? (app.enabled ? "enabled" : "disabled") +
          ", matches " +
          app.matches.join(", ")
        : "SDK app, " + app.surface;
    lines.push(
      "This chat is about the app " +
        JSON.stringify(app.name) +
        " (id " +
        JSON.stringify(appKey(app)) +
        ", " +
        details +
        "). Read its code with list_apps and update it with save_app and this id.",
    );
  }
  lines.push(...describePicks(picks));
  if (references?.length) lines.push(referenceContext(references));
  return "<tansy-context>\n" + lines.join("\n") + "\n</tansy-context>\n\n";
}
