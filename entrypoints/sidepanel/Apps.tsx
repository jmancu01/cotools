import { useState } from "react";
import { Globe, MessageSquarePlus, Trash2 } from "lucide-react";
import { deleteApp, saveApp, type App } from "../../shared/apps";
import type { Chat } from "./state";
import { BackButton, ChatRow, ScriptsBanner } from "./Chat";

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
      className="appSwitch"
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
    >
      <span />
    </button>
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
      <header>
        <BackButton onClick={back} title="Back to chat" />
        Apps
      </header>
      <main className="list">
        {!scripts && <ScriptsBanner />}
        {error && <div role="alert">{error}</div>}
        {!apps.length && (
          <div className="empty">
            <h2>No apps yet</h2>
            <p>
              Ask for a change in the chat and say you want to keep it. It is
              saved here and runs on every visit to that site.
            </p>
          </div>
        )}
        {apps.map((app) => {
          const count = chats.filter((c) => c.appId === app.id).length;
          return (
            <div className="row appRow" key={app.id}>
              <button className="title" onClick={() => open(app.id)}>
                <span>{app.name}</span>
                <small>
                  {sites(app)} · {count} {count === 1 ? "chat" : "chats"}
                </small>
              </button>
              <Switch app={app} onError={setError} />
            </div>
          );
        })}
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
      <header>
        <BackButton onClick={back} title="Back to apps" />
        <span className="headerTitle">{app.name}</span>
        <div className="spacer" />
        <Switch app={app} onError={setError} />
      </header>
      <main className="list">
        {error && <div role="alert">{error}</div>}
        <p className="site">
          <Globe size={14} /> {app.matches.join(", ")}
        </p>
        <p className="muted">
          {app.enabled
            ? "Runs on every visit to these pages."
            : "Paused. Turn it on to run it again."}{" "}
          {app.js.trim() && "Script changes apply when the page reloads."}
        </p>
        <button className="primary" onClick={newChat}>
          <MessageSquarePlus />
          New chat about this app
        </button>
        <h2>Chats</h2>
        {!own.length && <p className="muted">No chats yet.</p>}
        {own.map((c) => (
          <ChatRow key={c.id} chat={c} open={openChat} />
        ))}
        <details>
          <summary>Code</summary>
          {app.css.trim() && (
            <>
              <h3>CSS</h3>
              <pre>{app.css}</pre>
            </>
          )}
          {app.js.trim() && (
            <>
              <h3>JavaScript · {app.runAt.replace("document_", "")}</h3>
              <pre>{app.js}</pre>
            </>
          )}
        </details>
        {confirm ? (
          <div className="confirm">
            Delete this app? Its chats stay in your history.
            <div>
              <button onClick={() => setConfirm(false)}>Cancel</button>
              <button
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
          <button className="danger" onClick={() => setConfirm(true)}>
            <Trash2 />
            Delete app
          </button>
        )}
      </main>
    </>
  );
}
