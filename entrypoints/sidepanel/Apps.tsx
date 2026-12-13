import {
  CheckNow,
  FeatureStatus,
  RepairSettings,
  useHealth,
} from "./AppHealth";
import { AppUndo } from "./AppUndo";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { mountLibrary, surfaceText } from "../../extension/library.js";
import { useLibrary } from "./library";
import { command } from "./tool-store";
import { I } from "../../extension/kit.js";
import { appKey, type CatalogApp, type SiteApp } from "../../shared/catalog";
import type { Chat } from "./state";
import { BackButton, ChatRow, Head, Icon, ScriptsBanner } from "./Chat";

const sites = (app: SiteApp) =>
  app.matches
    .map((m) => m.replace(/^[^:]+:\/\//, "").replace(/\/\*$/, ""))
    .join(", ");

export function AppsView(props: {
  chats: Chat[];
  scripts: boolean;
  back: () => void;
  newChat: () => void;
  open: (key: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const library = useLibrary();
  const latest = useRef({ library, props });
  latest.current = { library, props };
  const update = useRef<ReturnType<typeof mountLibrary> | null>(null);
  useEffect(() => {
    const ui = mountLibrary(
      ref.current!,
      async (action: string, key: string, html?: string) => {
        const { library, props } = latest.current;
        const { run, stop, running, apps, edit, remove, report } = library;
        try {
          if (action === "new") return props.newChat();
          if (action === "template") {
            const { id } = await command<{ id: string }>("save", {
              id: "template:" + key,
              html,
              source: "template",
            });
            await run(id);
            return;
          }
          const app = apps[key];
          if (!app) return;
          switch (action) {
            case "detail":
              return props.open(key);
            case "edit":
              return edit(key);
            case "delete":
              return await remove(app);
            case "end":
              await stop(key);
              break;
            case "run":
              if (running[key] && app.surface !== "panel") await stop(key);
              else await run(key);
          }
        } catch (e) {
          report(e);
        }
      },
      library.report,
    );
    update.current = ui;
    return () => ui.destroy();
  }, []);
  const { chats } = props;
  const health = useHealth().items;
  const { apps, running } = library;
  useEffect(() => {
    const counts = new Map<string, number>();
    for (const chat of chats) {
      for (const key of chat.appKeys)
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const rows = Object.entries(apps).map(([key, app]) => [
      key,
      {
        ...app,
        id: key,
        chats: counts.get(key),
        needsRepair:
          app.kind === "site" &&
          health.some(
            (i) => i.app.id === app.id && (i.report?.failures ?? 0) >= 3,
          ),
      },
    ]);
    update.current?.render(Object.fromEntries(rows), running);
  }, [apps, chats, running, health]);
  return (
    <>
      <Head
        title="Apps"
        left={<BackButton onClick={props.back} title="Back to chat" />}
      >
        <button className="ib" title="New chat" onClick={props.newChat}>
          <Icon html={I.edit} />
        </button>
      </Head>
      <main id="view">
        {!props.scripts && <ScriptsBanner />}
        <div ref={ref} style={{ display: "contents" }} />
      </main>
    </>
  );
}

type DetailProps = {
  chats: Chat[];
  back: () => void;
  openChat: (id: string) => void;
  newChat: () => void;
  busy: boolean;
  removed: () => void;
};

export function AppView({
  app,
  canEdit,
  removeFeature,
  ...props
}: DetailProps & {
  app: CatalogApp;
  canEdit: boolean;
  removeFeature: (featureId: string) => Promise<void>;
}) {
  const { running, run, stop, remove } = useLibrary();
  const key = appKey(app);
  const on = !!running[key];
  const synced = app.kind === "html" && app.source === "cli";
  return (
    <Details
      {...props}
      name={app.name}
      chats={props.chats.filter((c) => c.appKeys.includes(key))}
      remove={synced ? undefined : () => remove(app)}
      control={
        app.surface === "panel" ? (
          <>
            {on && (
              <button
                data-ui="button"
                data-variant="ghost"
                data-size="small"
                onClick={() => void stop(key)}
              >
                Stop
              </button>
            )}
            <button
              data-ui="button"
              data-size="small"
              onClick={() => void run(key)}
            >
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
        )
      }
      code={
        app.kind === "html" ? (
          <pre>{app.html}</pre>
        ) : (
          <>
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
          </>
        )
      }
    >
      <div className="revision app-site">
        {app.kind === "site" ? (
          <span title={app.matches.join(", ")}>{sites(app)}</span>
        ) : (
          <span>{surfaceText(app)}</span>
        )}
        <small aria-label={`Version ${app.version}`}>v{app.version}</small>
        <AppUndo app={app} busy={props.busy} />
      </div>
      <CheckNow key={app.updatedAt + ":" + on} app={app} />
      {app.kind === "site" ? (
        <SiteFeatures
          app={app}
          busy={props.busy}
          canEdit={canEdit}
          removeFeature={removeFeature}
        />
      ) : (
        <>
          {app.description && <p className="note">{app.description}</p>}
          {synced && (
            <p className="note">
              Synced from your folder. Chat edits save a copy.
            </p>
          )}
        </>
      )}
    </Details>
  );
}

function SiteFeatures({
  app,
  busy,
  canEdit,
  removeFeature,
}: {
  app: SiteApp;
  busy: boolean;
  canEdit: boolean;
  removeFeature: (featureId: string) => Promise<void>;
}) {
  const [error, setError] = useState("");
  return (
    <>
      {error && (
        <div className="err" role="alert">
          <p>{error}</p>
        </div>
      )}
      <h2>Features</h2>
      {app.features.length ? (
        <ul className="app-features">
          {app.features.map((feature) => (
            <li key={feature.id} data-ui="row">
              <span data-grow="">
                {feature.name}
                <FeatureStatus app={app} feature={feature} />
              </span>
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
      <RepairSettings app={app} />
      {!app.enabled ? (
        <p className="note">Paused. Turn on this app to test edits.</p>
      ) : !canEdit && app.features.length > 0 ? (
        <p className="note">Connect a browser agent to edit features.</p>
      ) : null}
    </>
  );
}

function Details({
  name,
  chats: own,
  control,
  children,
  code,
  remove,
  back,
  newChat,
  openChat,
  busy,
  removed,
}: DetailProps & {
  name: string;
  control: ReactNode;
  children: ReactNode;
  code: ReactNode;
  remove?: () => Promise<unknown>;
}) {
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Head
        title={name}
        left={<BackButton onClick={back} title="Back to apps" />}
      >
        {control}
      </Head>
      <main id="view">
        <div className="plain">
          {error && (
            <div className="err" role="alert">
              <p>{error}</p>
            </div>
          )}
          {children}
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
            {code}
          </details>
          {remove &&
            (confirm ? (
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
                        await remove();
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
            ))}
        </div>
      </main>
    </>
  );
}
