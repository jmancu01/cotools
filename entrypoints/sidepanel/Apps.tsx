import { AppUndo } from "./AppUndo";
import { useState } from "react";
import { I } from "../../extension/kit.js";
import { deleteApp, saveApp, type App } from "../../shared/apps";
import type { Chat } from "./state";
import { BackButton, ChatRow, Head, Icon, ScriptsBanner } from "./Chat";

function Switch({
  app,
  onError,
}: {
  app: App;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      data-part="toggle"
      role="switch"
      aria-label={app.name}
      aria-checked={app.enabled}
      disabled={busy}
      type="button"
      className="sw"
      onClick={async () => {
        setBusy(true);
        onError("");
        try {
          await saveApp({ id: app.id, enabled: !app.enabled });
        } catch (e) {
          onError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

const sites = (app: App) =>
  app.matches
    .map((m) => m.replace(/^[^:]+:\/\//, "").replace(/\/\*$/, ""))
    .join(", ");

export function AppsView({
  apps,
  chats,
  scripts,
  back,
  open,
}: {
  apps: App[];
  chats: Chat[];
  scripts: boolean;
  back: () => void;
  open: (id: string) => void;
}) {
  const [error, setError] = useState("");
  return (
    <>
      <Head
        title="Apps"
        left={<BackButton onClick={back} title="Back to chat" />}
      />
      <main id="view">
        {!scripts && <ScriptsBanner />}
        <div className="plain">
          {error && (
            <div className="err" role="alert">
              <p>{error}</p>
            </div>
          )}
          {!apps.length && (
            <div className="blank">
              <h2>No apps yet</h2>
              <p>
                Ask for a website customization in chat. It is saved here and
                runs on every visit to that site.
              </p>
            </div>
          )}
          {apps.length > 0 && (
            <div data-ui="list" data-variant="flat" className="apps-list">
              {apps.map((app) => {
                const count = chats.filter((c) => c.appId === app.id).length;
                return (
                  <div
                    data-ui="item"
                    data-on={app.enabled ? "" : undefined}
                    key={app.id}
                  >
                    <span data-part="tile">
                      <Icon html={I.tool} />
                    </span>
                    <button
                      type="button"
                      data-part="app"
                      data-grow=""
                      onClick={() => open(app.id)}
                    >
                      <b>{app.name}</b>
                      <small>
                        {sites(app)} · {count} {count === 1 ? "chat" : "chats"}
                      </small>
                    </button>
                    <Switch app={app} onError={setError} />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </>
  );
}

export function AppView({
  app,
  chats,
  back,
  openChat,
  newChat,
  busy,
  canEdit,
  removeFeature,
  removed,
}: {
  app: App;
  chats: Chat[];
  back: () => void;
  openChat: (id: string) => void;
  newChat: () => void;
  busy: boolean;
  canEdit: boolean;
  removeFeature: (featureId: string) => Promise<void>;
  removed: () => void;
}) {
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const own = chats.filter((c) => c.appId === app.id);
  return (
    <>
      <Head
        title={app.name}
        left={<BackButton onClick={back} title="Back to apps" />}
      >
        <Switch app={app} onError={setError} />
      </Head>
      <main id="view">
        <div className="plain">
          {error && (
            <div className="err" role="alert">
              <p>{error}</p>
            </div>
          )}
          <div className="revision app-site">
            <span title={app.matches.join(", ")}>{sites(app)}</span>
            <small aria-label={`Version ${app.version}`}>v{app.version}</small>
            <AppUndo app={app} busy={busy} />
          </div>
          <h2>Features</h2>
          {app.features.length ? (
            <ul className="app-features">
              {app.features.map((feature) => (
                <li key={feature.id} data-ui="row">
                  <span data-grow="">{feature.name}</span>
                  <button
                    type="button"
                    data-ui="button"
                    data-size="small"
                    data-variant="ghost"
                    aria-label={`Remove ${feature.name} with AI`}
                    title="Create a new version without this feature"
                    disabled={busy || !canEdit || !app.enabled}
                    onClick={() => {
                      setError("");
                      void removeFeature(feature.id).catch((e) =>
                        setError(e.message),
                      );
                    }}
                  >
                    Remove with AI
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="note">
              {app.css || app.js
                ? "Edit this app in chat to identify its features."
                : "No active features."}
            </p>
          )}
          {!app.enabled ? (
            <p className="note">Paused. Turn on this app to test edits.</p>
          ) : !canEdit && app.features.length > 0 ? (
            <p className="note">Connect a browser agent to edit features.</p>
          ) : null}
          <div data-ui="row" data-align="between" className="app-chats">
            <h2>Chats</h2>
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
          {!own.length && <p className="note">No chats yet.</p>}
          {own.length > 0 && (
            <div data-ui="list" data-variant="flat">
              {own.map((c) => (
                <ChatRow key={c.id} chat={c} open={openChat} />
              ))}
            </div>
          )}
          <details className="app-code">
            <summary>Code</summary>
            <p className="muted">{app.matches.join(", ")}</p>
            {app.js.trim() && (
              <p className="muted">
                Reload other tabs to apply script changes.
              </p>
            )}
            {app.css.trim() && (
              <>
                <h2>CSS</h2>
                <pre>{app.css}</pre>
              </>
            )}
            {app.js.trim() && (
              <>
                <h2>JavaScript · {app.runAt.replace("document_", "")}</h2>
                <pre>{app.js}</pre>
              </>
            )}
          </details>
          {confirm ? (
            <div className="confirm">
              <p className="note">
                Delete this app? Its chats stay in your history.
              </p>
              <div className="two-btn">
                <button
                  type="button"
                  data-ui="button"
                  data-variant="ghost"
                  onClick={() => setConfirm(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-ui="button"
                  data-variant="danger"
                  onClick={async () => {
                    try {
                      await deleteApp(app.id);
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
            <button
              type="button"
              data-ui="button"
              data-size="small"
              data-variant="ghost"
              className="app-delete"
              onClick={() => setConfirm(true)}
            >
              Delete app
            </button>
          )}
        </div>
      </main>
    </>
  );
}
