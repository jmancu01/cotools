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
                Ask for a change in the chat and say you want to keep it. It is
                saved here and runs on every visit to that site.
              </p>
            </div>
          )}
          {apps.length > 0 && (
            <div className="panel-card group">
              {apps.map((app) => {
                const count = chats.filter((c) => c.appId === app.id).length;
                return (
                  <div className="item" key={app.id}>
                    <span className="ico">
                      <Icon html={I.tool} />
                    </span>
                    <button
                      type="button"
                      className="t"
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
  removed,
}: {
  app: App;
  chats: Chat[];
  back: () => void;
  openChat: (id: string) => void;
  newChat: () => void;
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
          <p className="note">{app.matches.join(", ")}</p>
          <p className="note">
            {app.enabled
              ? "Runs on every visit to these pages."
              : "Paused. Turn it on to run it again."}{" "}
            {app.js.trim() && "Script changes apply when the page reloads."}
          </p>
          <button type="button" className="btn wide press gap" onClick={newChat}>
            New chat about this app
          </button>
          <h2>Chats</h2>
          {!own.length && <p className="note">No chats yet.</p>}
          {own.length > 0 && (
            <div className="panel-card group">
              {own.map((c) => (
                <ChatRow key={c.id} chat={c} open={openChat} />
              ))}
            </div>
          )}
          <details>
            <summary>Code</summary>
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
                  className="btn quiet press"
                  onClick={() => setConfirm(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn press"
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
            <div className="panel-card group last">
              <button
                type="button"
                className="item danger"
                onClick={() => setConfirm(true)}
              >
                Delete app
              </button>
            </div>
          )}
        </div>
      </main>
    </>
  );
}
