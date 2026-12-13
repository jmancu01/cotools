import { useEffect, useState } from "react";
import {
  History,
  Pencil,
  Trash2,
  Palette,
  MousePointer2,
  Globe,
  RotateCcw,
} from "lucide-react";
import { listTools, changeTool, revokeSite } from "../../shared/sites";
import { sitePattern, type Tool } from "../../shared/tools";

export function Library({
  start,
}: {
  start: (edit?: Tool, theme?: boolean) => void;
}) {
  const [access, setAccess] = useState(new Set<string>());
  const [apps, setApps] = useState<Tool[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState("");
  const [confirm, setConfirm] = useState("");
  useEffect(() => {
    let revision = 0;
    async function refresh() {
      const token = ++revision;
      try {
        const apps = await listTools();
        const patterns = new Set(apps.map((app) => sitePattern(app.origin)));
        const granted = new Set<string>();
        await Promise.all(
          [...patterns].map(async (pattern) => {
            if (await browser.permissions.contains({ origins: [pattern] }))
              granted.add(pattern);
          }),
        );
        if (token === revision) {
          setAccess(granted);
          setApps(apps);
        }
      } catch {
        setError("Could not load your apps.");
      }
    }
    refresh();
    function changed(changes: Record<string, unknown>, area: string) {
      if (
        area === "local" &&
        Object.keys(changes).some((k) => k.startsWith("site:"))
      )
        refresh();
    }
    browser.storage.onChanged.addListener(changed);
    browser.permissions.onRemoved.addListener(refresh);
    browser.permissions.onAdded.addListener(refresh);
    return () => {
      browser.storage.onChanged.removeListener(changed);
      browser.permissions.onRemoved.removeListener(refresh);
      browser.permissions.onAdded.removeListener(refresh);
    };
  }, []);
  async function update(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setConfirm("");
    try {
      await action();
      setExpanded("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const groups = new Map<string, Tool[]>();
  for (const app of apps) {
    const host = sitePattern(app.origin);
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host)!.push(app);
  }
  return (
    <>
      <button className="primary" onClick={() => start(undefined, true)}>
        <Palette />
        Design a site theme
      </button>
      <button className="secondary" onClick={() => start()}>
        <MousePointer2 />
        Select an element
      </button>
      {error && <div role="alert">{error}</div>}
      {!apps.length && (
        <div className="emptyApps">
          <h2>Build your first app</h2>
          <p>
            Open a site and click the Cotools toolbar icon. Preview a theme or a
            change to one element, then save it here for future visits.
          </p>
        </div>
      )}
      {[...groups].map(([pattern, items]) => (
        <section className="site" key={pattern}>
          <div className="siteHeader">
            <Globe size={15} />
            <strong>{pattern.slice(0, -2)}</strong>
            {access.has(pattern) ? (
              <button disabled={busy} onClick={() => setConfirm(pattern)}>
                Revoke access
              </button>
            ) : (
              <small>Access off</small>
            )}
          </div>
          {confirm === pattern && (
            <div className="confirm">
              Pause all apps and remove access to this site?
              <div>
                <button onClick={() => setConfirm("")}>Cancel</button>
                <button onClick={() => update(() => revokeSite(pattern))}>
                  Revoke site access
                </button>
              </div>
            </div>
          )}
          {items.map((item) => {
            const enabled = access.has(pattern) && item.enabled !== false;
            return (
              <div className="appRow" key={item.id}>
                <div className="row">
                  <div className="toolName">
                    <strong>{item.plan.name}</strong>
                    <small>
                      {item.target ? "Selection" : "Site theme"} · v
                      {item.version ?? 1} · {enabled ? "On" : "Off"}
                      {new URL(item.origin).port ? " · " + item.origin : ""}
                    </small>
                  </div>
                  <button
                    role="switch"
                    aria-label={item.plan.name}
                    aria-checked={enabled}
                    disabled={busy}
                    className="appSwitch"
                    onClick={() =>
                      update(() =>
                        changeTool(item, { kind: "toggle", enabled: !enabled }),
                      )
                    }
                  >
                    <span />
                  </button>
                </div>
                <div className="appActions">
                  <button
                    title="Edit tool"
                    disabled={busy}
                    onClick={() => start(item)}
                  >
                    <Pencil />
                    Edit
                  </button>
                  <button
                    disabled={busy}
                    aria-expanded={expanded === item.id}
                    onClick={() =>
                      setExpanded(expanded === item.id ? "" : item.id)
                    }
                  >
                    <History />
                    Versions
                  </button>
                  <button
                    title="Remove tool"
                    disabled={busy}
                    onClick={() => setConfirm(item.id)}
                  >
                    <Trash2 />
                  </button>
                </div>
                {confirm === item.id && (
                  <div className="confirm">
                    Delete this app and its saved versions?
                    <div>
                      <button onClick={() => setConfirm("")}>Cancel</button>
                      <button
                        onClick={() =>
                          update(() => changeTool(item, { kind: "remove" }))
                        }
                      >
                        Delete app
                      </button>
                    </div>
                  </div>
                )}
                {expanded === item.id && (
                  <div className="versions">
                    <strong>Current version · v{item.version ?? 1}</strong>
                    {!item.history?.length ? (
                      <p>Save an edit to keep a previous version here.</p>
                    ) : (
                      <p>
                        Restoring creates a new version. The last 10 versions
                        are kept.
                      </p>
                    )}
                    {item.history
                      ?.slice()
                      .reverse()
                      .map((previous) => (
                        <div className="row" key={previous.version}>
                          <div className="toolName">
                            v{previous.version} · {previous.plan.name}
                            <small>
                              {previous.savedAt
                                ? new Date(previous.savedAt).toLocaleString()
                                : "Original version"}
                            </small>
                          </div>
                          <button
                            disabled={busy}
                            aria-label={"Restore v" + previous.version}
                            onClick={() =>
                              update(() =>
                                changeTool(item, {
                                  kind: "restore",
                                  revision: previous,
                                }),
                              )
                            }
                          >
                            <RotateCcw />
                            Restore
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}
    </>
  );
}
