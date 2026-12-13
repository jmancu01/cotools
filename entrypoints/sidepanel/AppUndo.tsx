import { Redo2, Undo2 } from "lucide-react";
import { useState } from "react";
import { matchesUrl, restoreApp, type App } from "../../shared/apps";

export function AppUndo({ app, busy }: { app: App; busy: boolean }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  if (!app.previous) return null;
  const redo = app.previous.version > app.version;
  const action = redo ? "Redo" : "Undo";
  const Arrow = redo ? Redo2 : Undo2;

  async function restore() {
    setPending(true);
    setError("");
    try {
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      const restored = await restoreApp(app);
      // Replacing a stylesheet is live, but a script can leave event handlers behind.
      if (
        tab?.id &&
        restored.enabled &&
        (app.js || restored.js) &&
        (matchesUrl(app.matches, tab.url) ||
          matchesUrl(restored.matches, tab.url))
      ) {
        const current = await browser.tabs.get(tab.id).catch(() => undefined);
        if (current?.url === tab.url) {
          await browser.tabs
            .reload(tab.id)
            .catch(() =>
              setError("Restored. Reload the page to apply script changes."),
            );
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <button
        type="button"
        data-ui="button"
        data-size="small"
        data-variant="ghost"
        aria-label={`${action} to v${app.previous.version}`}
        disabled={busy || pending}
        onClick={() => void restore()}
        title={`Restore version ${app.previous.version} without AI`}
      >
        <Arrow size={15} aria-hidden="true" />
        {action}
      </button>
      {error && (
        <span className="err" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
