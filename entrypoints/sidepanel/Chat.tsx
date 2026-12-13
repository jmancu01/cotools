import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import {
  ArrowLeft,
  ArrowUp,
  Camera,
  Code2,
  Compass,
  History,
  LayoutGrid,
  LoaderCircle,
  Package,
  Square,
  SquarePen,
  Terminal,
  Trash2,
  Wrench,
} from "lucide-react";
import type { Provider } from "../../shared/protocol";
import type { App } from "../../shared/apps";
import type { Chat, Part, State } from "./state";

export const providerName = { claude: "Claude Code", codex: "Codex" };

const steps: Record<string, { label: string; icon: typeof Wrench }> = {
  screenshot: { label: "Looked at the page", icon: Camera },
  run_js: { label: "Ran JavaScript", icon: Code2 },
  navigate: { label: "Navigated", icon: Compass },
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

export function ChatView({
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
  state: State;
  app?: App;
  scripts: boolean;
  storageError: boolean;
  send: (text: string) => Promise<boolean>;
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
  async function submit() {
    const text = draft.trim();
    if (!text || busy || status !== "ready") return;
    follow.current = true;
    if (await send(text)) setDraft("");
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
                : "Ask about this page or describe a change. The agent looks at the screen, makes the change and checks it. Say “keep it” to save it as an app that runs on every visit."}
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
        <div className="composer">
          <textarea
            rows={2}
            ref={input}
            aria-label="Message"
            placeholder={
              app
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
