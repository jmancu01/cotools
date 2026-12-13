import type { Settings } from "../../entrypoints/sidepanel/settings";
import type { Selection } from "../../entrypoints/sidepanel/state";

export function applied(s: Settings, choice: Selection): Settings {
  return {
    ...s,
    native: true,
    provider:
      choice.api ?? (choice.provider === "claude" ? "claude-code" : "codex"),
    account: choice.api ? undefined : (choice.account ?? choice.provider),
    model: choice.model,
  };
}
