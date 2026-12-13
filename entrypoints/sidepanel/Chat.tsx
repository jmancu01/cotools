import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import {
  Activity,
  ArrowLeft,
  ArrowUp,
  Camera,
  Code2,
  Compass,
  History,
  LayoutGrid,
  ListTree,
  LoaderCircle,
  Package,
  ScanSearch,
  Square,
  SquareDashedMousePointer,
  SquarePen,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import type { Provider } from "../../shared/protocol";
import type { App } from "../../shared/apps";
import type { Picked } from "../../shared/inspection";
import type { Chat, Part, State } from "./state";
import { highlight, startPick, type PickSession } from "./tools";

export const providerName = { claude: "Claude Code", codex: "Codex" };

const steps: Record<string, { label: string; icon: typeof Wrench }> = {
  screenshot: { label: "Looked at the page", icon: Camera },
  run_js: { label: "Ran JavaScript", icon: Code2 },
  navigate: { label: "Navigated", icon: Compass },
  list_controls: { label: "Listed controls", icon: ListTree },
  inspect: { label: "Inspected an element", icon: ScanSearch },
  observe: { label: "Observed what changed", icon: Activity },
  list_apps: { label: "Read apps", icon: Package },
  save_app: { label: "Saved app", icon: Package },
  delete_app: { label: "Deleted app", icon: Trash2 },
  command: { label: "Ran a command", icon: Terminal },
  Bash: { label: "Ran a command", icon: Terminal },
};
// Claude Code loads deferred tools with ToolSearch. It is not a user-visible step.
const hidden = new Set(["ToolSearch"]);
function Step({ part }: { part: Extract<Part, { kind: "tool" }> }) {
  const name = part.name.replace(/^mcp__cotools__/, "");
  if (hidden.has(name)) return null;
  const step = steps[name] ?? { label: name, icon: Wrench };
  const Icon = step.icon;
  return (
    <div className="step">
      <Icon size={14} />
      <span>{step.label}</span>
      {part.detail && name !== "screenshot" && <small>{part.detail}</small>}
    </div>
  );
}

function Reply({ text }: { text: string }) {
  return (
    <Markdown
      skipHtml
      components={{
        a: ({ href, children }) => (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        ),
      }}
    >
      {text}
    </Markdown>
  );
}

// Elements chosen with the picker, as chips in the composer and in sent messages.
function Picks({
  picks,
  windowId,
  remove,
  toggleAll,
}: {
  picks: Picked[];
  windowId: number;
  remove?: (index: number) => void;
  toggleAll?: (index: number) => void;
}) {
  return (
    <div className="picks">
      {picks.map((p, i) => (
        <span
          key={p.selector}
          className="pick"
          title={p.all && p.similar ? p.similar.selector : p.selector}
          onMouseEnter={() => void highlight(windowId, p)}
          onMouseLeave={() => void highlight(windowId, null)}
        >
          <SquareDashedMousePointer size={13} aria-hidden />
          <b>{p.kind}</b>
          {p.label && <span className="pickLabel">{p.label}</span>}
          {p.similar &&
            (toggleAll ? (
              <button
                className="all"
                aria-pressed={!!p.all}
                title={
                  p.all
                    ? "Only this element"
                    : `All ${p.similar.count} similar elements`
                }
                onClick={() => toggleAll(i)}
              >
                {p.all ? `All ${p.similar.count}` : `+${p.similar.count - 1}`}
              </button>
            ) : (
              p.all && <small>All {p.similar.count}</small>
            ))}
          {remove && (
            <button
              className="unpick"
              title="Remove selection"
              onClick={() => remove(i)}
            >
              <X size={12} />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

export function ChatView({
  windowId,
  state,
  app,
  scripts,
  storageError,
  send,
  stop,
  reconnect,
  setProvider,
  openApps,
  openApp,
  openHistory,
  newChat,
}: {
  windowId: number;
  state: State;
  app?: App;
  scripts: boolean;
  storageError: boolean;
  send: (text: string, picks: Picked[]) => Promise<boolean>;
  stop: () => void;
  reconnect: () => void;
  setProvider: (provider: Provider) => void;
  openApps: () => void;
  openApp: (id: string) => void;
  openHistory: () => void;
  newChat: () => void;
}) {
  const { provider, status, error, running } = state;
  const chat = state.chats.find((c) => c.id === state.active);
  const busy = !!running;
  const [draft, setDraft] = useState("");
  const log = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current && log.current)
      log.current.scrollTop = log.current.scrollHeight;
  }, [chat]);
  useEffect(() => {
    follow.current = true;
    if (!busy) input.current?.focus();
  }, [busy, state.active]);
  const [picks, setPicks] = useState<Picked[]>([]);
  const [picking, setPicking] = useState<PickSession | null>(null);
  const [pickError, setPickError] = useState("");
  async function togglePick() {
    if (picking) return picking.cancel();
    setPickError("");
    let session: PickSession;
    try {
      session = await startPick(windowId);
    } catch (error) {
      setPickError((error as Error).message);
      return;
    }
    setPicking(session);
    const picked = await session.result;
    setPicking(null);
    if (!picked) return;
    setPicks((list) =>
      [...list.filter((p) => p.selector !== picked.selector), picked].slice(-6),
    );
    input.current?.focus();
  }
  // The page rarely has keyboard focus while picking, so the panel relays keys.
  useEffect(() => {
    if (!picking) return;
    const keys = (e: KeyboardEvent) => {
      const action = {
        Escape: picking.cancel,
        ArrowUp: () => picking.step("up"),
        ArrowDown: () => picking.step("down"),
        Enter: picking.confirm,
      }[e.key];
      if (!action || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      action();
    };
    window.addEventListener("keydown", keys, true);
    return () => {
      window.removeEventListener("keydown", keys, true);
      picking.cancel();
    };
  }, [picking]);
  async function submit() {
    const text = draft.trim();
    if (!text || busy || status !== "ready") return;
    follow.current = true;
    if (await send(text, picks)) {
      setDraft("");
      setPicks([]);
    }
  }
  return (
    <>
      <header>
        <img src="/mark.svg" width="26" alt="" />
        Cotools
        <div className="spacer" />
        <button title="Apps" className="labelled" onClick={openApps}>
          <LayoutGrid /> <span>Apps</span>
        </button>
        <button title="Chat history" onClick={openHistory}>
          <History />
        </button>
        <button title="New chat" disabled={busy} onClick={newChat}>
          <SquarePen />
        </button>
      </header>
      {app && (
        <button className="scope" onClick={() => openApp(app.id)}>
          <Package size={14} />
          <span>{app.name}</span>
          <small>{app.enabled ? "On" : "Off"}</small>
        </button>
      )}
      <main
        ref={log}
        onScroll={(e) => {
          const m = e.currentTarget;
          follow.current = m.scrollHeight - m.scrollTop - m.clientHeight < 60;
        }}
      >
        {!scripts && <ScriptsBanner />}
        {chat?.messages.length ? (
          <div role="log" aria-label="Conversation">
            {chat.messages.map((m, i) =>
              m.role === "user" ? (
                <article key={i} className="user">
                  {m.text}
                  {m.picks?.length ? (
                    <Picks picks={m.picks} windowId={windowId} />
                  ) : null}
                </article>
              ) : (
                <article key={i} className="assistant">
                  <strong className="author">
                    <Terminal size={15} />
                    {providerName[chat.provider]}
                  </strong>
                  {m.parts.map((part, j) =>
                    part.kind === "text" ? (
                      <Reply key={j} text={part.text} />
                    ) : (
                      <Step key={j} part={part} />
                    ),
                  )}
                  {running === chat.id && i === chat.messages.length - 1 ? (
                    <span className="thinking">
                      <LoaderCircle size={14} /> Working…
                    </span>
                  ) : m.failed ? (
                    <div role="alert">{m.failed}</div>
                  ) : (
                    !m.parts.length && <em>Response interrupted</em>
                  )}
                </article>
              ),
            )}
          </div>
        ) : (
          <section className="welcome">
            <img src="/mark.svg" width="48" alt="" />
            <h1>{app ? "Change " + app.name : "What should change?"}</h1>
            <p>
              {app
                ? "Describe what to change in this app. The agent updates it, reloads the page and checks the result."
                : "Ask about this page or describe a change. The agent looks at the screen, makes the change and checks it. Say “keep it” to save it as an app that runs on every visit. Use Select to point at something on the page."}
            </p>
          </section>
        )}
      </main>
      <footer>
        {storageError && (
          <div role="alert">Chrome could not save this conversation.</div>
        )}
        {error && (
          <div role="alert">
            {error}
            {status === "offline" && (
              <button onClick={reconnect}>Reconnect</button>
            )}
          </div>
        )}
        {pickError && <div role="alert">{pickError}</div>}
        {picking && (
          <div className="picking" aria-live="polite">
            <span className="pulse" />
            <span>Click an element on the page</span>
            <span className="keys">
              <kbd>↑</kbd>
              <kbd>↓</kbd> pick the parent or child · <kbd>Esc</kbd> cancel
            </span>
          </div>
        )}
        <div className="composer">
          {picks.length > 0 && (
            <Picks
              picks={picks}
              windowId={windowId}
              remove={(index) =>
                setPicks((list) => list.filter((_, j) => j !== index))
              }
              toggleAll={(index) =>
                setPicks((list) =>
                  list.map((p, j) => (j === index ? { ...p, all: !p.all } : p)),
                )
              }
            />
          )}
          <textarea
            rows={2}
            ref={input}
            aria-label="Message"
            placeholder={
              picks.length
                ? picks.length > 1 || picks[0]?.all
                  ? "What should happen to these?"
                  : "What should change here?"
                : app
                  ? "What should change in this app?"
                  : "Describe a change or ask…"
            }
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <div className="controls">
            <span className={status} title={state.version} role="status">
              <i />
              <select
                aria-label="AI provider"
                value={provider}
                disabled={busy}
                onChange={(e) => setProvider(e.target.value as Provider)}
              >
                <option value="claude">Claude Code</option>
                <option value="codex">Codex</option>
              </select>
              {status !== "ready" &&
                (status === "connecting" ? "Connecting…" : "Offline")}
            </span>
            <span className="spacer" />
            <button
              className={picking ? "select on" : "select"}
              title={
                !scripts
                  ? "Turn on Allow User Scripts to select elements"
                  : picking
                    ? "Cancel selection"
                    : "Select an element on the page"
              }
              aria-pressed={!!picking}
              disabled={!scripts}
              onClick={() => void togglePick()}
            >
              <SquareDashedMousePointer />
              <span>Select</span>
            </button>
            {busy ? (
              <button className="submit" title="Stop response" onClick={stop}>
                <Square fill="currentColor" size={13} />
              </button>
            ) : (
              <button
                className="submit"
                title="Send message"
                disabled={status !== "ready" || !draft.trim()}
                onClick={() => void submit()}
              >
                <ArrowUp />
              </button>
            )}
          </div>
        </div>
      </footer>
    </>
  );
}

export function ScriptsBanner() {
  return (
    <div className="banner" role="note">
      <strong>Allow user scripts</strong>
      <p>
        Cotools needs Chrome’s “Allow User Scripts” switch to run code on pages
        and keep your changes.
      </p>
      <button
        onClick={() =>
          void browser.tabs.create({
            url: "chrome://extensions/?id=" + browser.runtime.id,
          })
        }
      >
        Open extension details
      </button>
    </div>
  );
}

export function HistoryView({
  chats,
  apps,
  back,
  open,
  remove,
}: {
  chats: Chat[];
  apps: App[];
  back: () => void;
  open: (id: string) => void;
  remove: (id: string) => void;
}) {
  return (
    <>
      <header>
        <BackButton onClick={back} title="Back to chat" />
        Chat history
      </header>
      <main className="list">
        {!chats.length && <p className="muted">Your chats will appear here.</p>}
        {chats.map((c) => (
          <ChatRow
            key={c.id}
            chat={c}
            app={apps.find((a) => a.id === c.appId)}
            open={open}
            remove={remove}
          />
        ))}
      </main>
    </>
  );
}

export function ChatRow({
  chat,
  app,
  open,
  remove,
}: {
  chat: Chat;
  app?: App;
  open: (id: string) => void;
  remove?: (id: string) => void;
}) {
  return (
    <div className="row">
      <button className="title" onClick={() => open(chat.id)}>
        <span>{chat.title}</span>
        <small>
          {app ? app.name + " · " : ""}
          {providerName[chat.provider]}
          {chat.updatedAt
            ? " · " + new Date(chat.updatedAt).toLocaleDateString()
            : ""}
        </small>
      </button>
      {remove && (
        <button title="Remove from history" onClick={() => remove(chat.id)}>
          <Trash2 />
        </button>
      )}
    </div>
  );
}

export function BackButton({
  onClick,
  title,
}: {
  onClick: () => void;
  title: string;
}) {
  return (
    <button title={title} onClick={onClick}>
      <ArrowLeft />
    </button>
  );
}
