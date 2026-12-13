import { useState } from "react";
import { surfaceText } from "../../extension/library.js";
import { I } from "../../extension/kit.js";
import { appKey, type CatalogApp, type SiteApp } from "../../shared/catalog";
import { CheckNow, FeatureStatus, RepairSettings } from "./AppHealth";
import { ChatRow, Icon } from "./Chat";
import { useLibrary } from "./library";
import type { Chat } from "./state";

const sites = (app: SiteApp) =>
  app.matches
    .map((m) => m.replace(/^[^:]+:\/\//, "").replace(/\/\*$/, ""))
    .join(", ");

export function AppPanel({
  app,
  chats,
  busy,
  canEdit,
  removeFeature,
  openChat,
  newChat,
  removed,
}: {
  app: CatalogApp;
  chats: Chat[];
  busy: boolean;
  canEdit: boolean;
  removeFeature: (featureId: string) => Promise<void>;
  openChat: (id: string) => void;
  newChat: () => void;
  removed: () => void;
}) {
  const { running, run, stop, remove } = useLibrary();
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const key = appKey(app);
  const on = !!running[key];
  const synced = app.kind === "html" && app.source === "cli";
  return (
    <div className="app-panel" role="group" aria-label={app.name + " settings"}>
      {error && (
        <div className="err" role="alert">
          <p>{error}</p>
        </div>
      )}
      <div className="app-line">
        <span className="grow" title={app.kind === "site" ? app.matches.join(", ") : undefined}>
          {app.kind === "site" ? sites(app) : surfaceText(app)}
        </span>
        <CheckNow key={app.updatedAt + ":" + on} app={app} />
        {app.surface === "panel" ? (
          <>
            {on && (
              <button type="button" data-ui="button" data-variant="ghost" data-size="small" onClick={() => void stop(key)}>
                Stop
              </button>
            )}
            <button type="button" data-ui="button" data-size="small" onClick={() => void run(key)}>
              Open
            </button>
          </>
        ) : (
          <button
            type="button"
            className="sw"
            role="switch"
            aria-checked={on}
            aria-label={app.name}
            onClick={() => void (on ? stop(key) : run(key))}
          />
        )}
      </div>
      {app.kind === "html" && app.description && <p className="note">{app.description}</p>}
      {synced && <p className="note">Synced from your folder. Chat edits save a copy.</p>}
      {app.kind === "site" && (
        <>
          {app.features.map((feature) => (
            <div className="app-line" key={feature.id}>
              <span className="grow">
                {feature.name}
                <FeatureStatus app={app} feature={feature} />
              </span>
              <button
                type="button"
                className="ib"
                aria-label={`Remove ${feature.name} with AI`}
                title={canEdit ? "Remove with AI" : "Connect a browser agent to remove features"}
                disabled={busy || !canEdit || !app.enabled}
                onClick={() => {
                  setError("");
                  void removeFeature(feature.id).catch((e) => setError(e.message));
                }}
              >
                <Icon html={I.x} />
              </button>
            </div>
          ))}
          {!app.features.length && (
            <p className="note">
              {app.css || app.js ? "Ask for a change to identify its features." : "No active features."}
            </p>
          )}
          {!app.enabled && <p className="note">Paused. Turn on this app to test edits.</p>}
          <RepairSettings app={app} />
        </>
      )}
      <details data-ui="accordion" name={"app-" + key}>
        <summary>
          <span>Chats</span>
          <small>{chats.length}</small>
        </summary>
        <div>
        {chats.length > 0 && (
          <div data-ui="list" data-variant="flat">
            {chats.map((c) => (
              <ChatRow key={c.id} chat={c} open={openChat} />
            ))}
          </div>
        )}
        <button
          type="button"
          data-ui="button"
          data-size="small"
          data-variant="ghost"
          aria-label="New chat about this app"
          disabled={busy}
          onClick={newChat}
        >
          <Icon html={I.plus} /> New chat
        </button>
        </div>
      </details>
      <details data-ui="accordion" name={"app-" + key}>
        <summary>
          <span>Code</span>
        </summary>
        <div>
        {app.kind === "html" ? (
          <pre>{app.html}</pre>
        ) : (
          <>
            <p className="note">{app.matches.join(", ")}</p>
            {app.js.trim() && <p className="note">Reload other tabs to apply script changes.</p>}
            {app.css.trim() && <pre aria-label="CSS">{app.css}</pre>}
            {app.js.trim() && <pre aria-label="JavaScript">{app.js}</pre>}
          </>
        )}
        </div>
      </details>
      {!synced &&
        (confirm ? (
          <div className="confirm">
            <p className="note">Delete this app? Its chats stay in your history.</p>
            <div className="two-btn">
              <button type="button" data-ui="button" data-variant="ghost" onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button
                type="button"
                data-ui="button"
                data-variant="danger"
                onClick={async () => {
                  try {
                    await remove(app);
                    removed();
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                Delete app
              </button>
            </div>
          </div>
        ) : (
          <button type="button" data-ui="button" data-size="small" data-variant="ghost" className="app-delete" onClick={() => setConfirm(true)}>
            Delete app
          </button>
        ))}
    </div>
  );
}
