import { useEffect, useRef, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import { I, claudeMark } from "../../extension/kit.js";
import type { Provider } from "../../shared/protocol";
import type { App } from "../../shared/apps";
import type { Picked } from "../../shared/inspection";
import type { Chat, Part, State } from "./state";
import { highlight, startPick, type PickSession } from "./tools";

export const providerName = { claude: "Claude Code", codex: "Codex" };

export const Icon = ({ html }: { html: string }) => (
  <span className="i" aria-hidden dangerouslySetInnerHTML={{ __html: html }} />
);

export function Head({
  title,
  left,
  children,
}: {
  title?: string;
  left: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="phead">
      {left}
      <h1 id="title">{title}</h1>
      <div className="actions">{children}</div>
    </header>
  );
}

const steps: Record<string, { label: string; icon: string }> = {
  screenshot: { label: "Looked at the page", icon: I.page },
  run_js: { label: "Ran JavaScript", icon: I.code },
  navigate: { label: "Navigated", icon: I.right },
  list_controls: { label: "Listed controls", icon: I.text },
  inspect: { label: "Inspected an element", icon: I.spark },
  observe: { label: "Observed what changed", icon: I.clock },
  list_apps: { label: "Read apps", icon: I.tool },
  save_app: { label: "Saved app", icon: I.check },
  delete_app: { label: "Deleted app", icon: I.x },
  command: { label: "Ran a command", icon: I.chip },
  Bash: { label: "Ran a command", icon: I.chip },
};
// Claude Code loads deferred tools with ToolSearch. It is not a user-visible step.
const hidden = new Set(["ToolSearch"]);
type ToolPart = Extract<Part, { kind: "tool" }>;
const toolName = (part: ToolPart) => part.name.replace(/^mcp__cotools__/, "");
const stepOf = (name: string) => steps[name] ?? { label: name, icon: I.tool };

function Trail({ parts, live }: { parts: ToolPart[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  const labels = [...new Set(parts.map((p) => stepOf(toolName(p)).label))];
  const label = live
    ? stepOf(toolName(parts.at(-1)!)).label
    : labels.map((l, i) => (i ? l[0]!.toLowerCase() + l.slice(1) : l)).join(", ");
  return (
    <div className="trail" data-open={open || undefined}>
      <button
        type="button"
        className="step"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className={live ? "shine" : undefined}>{label}</span>
        <Icon html={I.right} />
      </button>
      <div className={open ? "fold open" : "fold"}>
        <div>
          <ol>
            {parts.map((part, i) => {
              const name = toolName(part);
              return (
                <li key={i}>
                  <i>
                    <Icon html={stepOf(name).icon} />
                  </i>
                  <div>
                    {stepOf(name).label}
                    {part.detail && name !== "screenshot" && (
                      <small>{part.detail}</small>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </div>
  );
}

// Text stays where it was said; the tool calls between two pieces of text share one line.
function Parts({ parts, live }: { parts: Part[]; live: boolean }) {
  const groups: (string | ToolPart[])[] = [];
  for (const part of parts) {
    if (part.kind === "text") groups.push(part.text);
    else if (!hidden.has(toolName(part))) {
      const last = groups.at(-1);
      if (Array.isArray(last)) last.push(part);
      else groups.push([part]);
    }
  }
  return groups.map((group, i) =>
    Array.isArray(group) ? (
      <Trail key={i} parts={group} live={live && i === groups.length - 1} />
    ) : (
      <div key={i} className="say">
        <Reply text={group} />
      </div>
    ),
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
          <Icon html={I.page} />
          <b>{p.kind}</b>
          {p.label && <span className="pickLabel">{p.label}</span>}
          {p.similar &&
            (toggleAll ? (
              <button
                type="button"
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
              type="button"
              className="unpick"
              title="Remove selection"
              onClick={() => remove(i)}
            >
              <Icon html={I.x} />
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
  openChat,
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
  openChat: (id: string) => void;
  newChat: () => void;
}) {
  const { provider, status, error, running } = state;
  const chat = state.chats.find((c) => c.id === state.active);
  const busy = !!running;
  const [draft, setDraft] = useState("");
  const log = useRef<HTMLDivElement>(null);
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
  const skin = provider === "codex" ? "gpt" : "claude";
  const claude = skin === "claude";
  const filled = !!chat?.messages.length;
  const alerts = (
    <>
      {storageError && (
        <div className="err" role="alert">
          <p>Chrome could not save this conversation.</p>
        </div>
      )}
      {error && (
        <div className="err" role="alert">
          <p>{error}</p>
          {status === "offline" && (
            <button className="btn small press" onClick={reconnect}>
              Reconnect
            </button>
          )}
        </div>
      )}
      {pickError && (
        <div className="err" role="alert">
          <p>{pickError}</p>
        </div>
      )}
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
    </>
  );
  const composer = (
    <form
      className="box composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {app && (
        <button type="button" className="scope" onClick={() => openApp(app.id)}>
          <Icon html={I.tool} />
          <span>{app.name}</span>
          <small>{app.enabled ? "On" : "Off"}</small>
        </button>
      )}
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
        rows={1}
        ref={input}
        aria-label="Message"
        placeholder={
          picks.length
            ? picks.length > 1 || picks[0]?.all
              ? "What should happen to these?"
              : "What should change here?"
            : app
              ? "What should change in this app?"
              : filled
                ? claude
                  ? "Reply…"
                  : "Ask anything"
                : claude
                  ? "How can I help you today?"
                  : "Ask anything"
        }
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
          }
        }}
      />
      <div className="tools">
        <span id="context">
          <button
            type="button"
            className="ib more"
            popoverTarget="more"
            aria-label="Add"
            title="Add"
            aria-pressed={!!picking}
          >
            <Icon html={I.plus} />
          </button>
        </span>
        <span className="grow" />
        <span id="pickModel" className={status} title={state.version} role="status">
          {status !== "ready" && (
            <small>{status === "connecting" ? "Connecting…" : "Offline"}</small>
          )}
          <button
            type="button"
            className="model"
            popoverTarget="models"
            aria-label="AI provider"
            disabled={busy}
          >
            <span>{providerName[provider]}</span>
            <Icon html={I.down} />
          </button>
        </span>
        <span id="go">
          {busy ? (
            <button
              type="button"
              className="go press"
              title="Stop response"
              aria-label="Stop response"
              onClick={stop}
            >
              <Icon html={I.stop} />
            </button>
          ) : (
            <button
              type="submit"
              className="go press"
              title="Send message"
              aria-label="Send message"
              disabled={status !== "ready" || !draft.trim()}
            >
              <Icon html={I.up} />
            </button>
          )}
        </span>
      </div>
    </form>
  );
  const close = (id: string) => document.getElementById(id)?.hidePopover();
  return (
    <>
      <Head
        left={
          <button
            type="button"
            className="ib"
            popoverTarget="recents"
            aria-label="Menu"
            title="Menu"
          >
            <Icon html={I.side} />
          </button>
        }
      >
        {(filled || app) && (
          <button
            type="button"
            className="ib"
            title="New chat"
            aria-label="New chat"
            disabled={busy}
            onClick={newChat}
          >
            <Icon html={I.edit} />
          </button>
        )}
      </Head>
      <div id="recents" popover="auto">
        <nav aria-label="Cotools">
          <button type="button" title="Apps" onClick={openApps}>
            <Icon html={I.tool} />
            Apps
          </button>
          <button type="button" title="Chat history" onClick={openHistory}>
            <Icon html={I.clock} />
            Chat history
          </button>
        </nav>
        {state.chats.length > 0 && (
          <div id="past">
            <h2>Recent chats</h2>
            <ul>
              {state.chats.slice(0, 8).map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    aria-current={c.id === state.active || undefined}
                    disabled={busy}
                    onClick={() => {
                      close("recents");
                      openChat(c.id);
                    }}
                  >
                    {c.title}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <main id="view">
        {!scripts && <ScriptsBanner />}
        <div className={"chat " + skin}>
          {filled ? (
            <>
              <div
                className="log"
                ref={log}
                onScroll={(e) => {
                  const m = e.currentTarget;
                  follow.current =
                    m.scrollHeight - m.scrollTop - m.clientHeight < 60;
                }}
              >
                <div id="messages" role="log" aria-label="Conversation">
                  {chat.messages.map((m, i) => {
                    if (m.role === "user")
                      return (
                        <div key={i} className="turn user">
                          <p className="me">{m.text}</p>
                          {m.picks?.length ? (
                            <Picks picks={m.picks} windowId={windowId} />
                          ) : null}
                        </div>
                      );
                    const live =
                      running === chat.id && i === chat.messages.length - 1;
                    const said = m.parts
                      .flatMap((p) => (p.kind === "text" ? [p.text] : []))
                      .join("\n\n");
                    return (
                      <div key={i} className="turn assistant">
                        <Parts parts={m.parts} live={live} />
                        {live ? (
                          claude ? (
                            <div className="sig work">
                              <Icon html={claudeMark(26)} />
                              <span className="shine">Working…</span>
                            </div>
                          ) : (
                            <p className="step">
                              <span className="shine">Working…</span>
                            </p>
                          )
                        ) : m.failed ? (
                          <div className="err" role="alert">
                            <p>{m.failed}</p>
                          </div>
                        ) : !m.parts.length ? (
                          <p className="step">Response interrupted</p>
                        ) : (
                          said && (
                            <div className="acts">
                              <button
                                type="button"
                                className="ib"
                                aria-label="Copy"
                                title="Copy"
                                onClick={() =>
                                  void navigator.clipboard.writeText(said)
                                }
                              >
                                <Icon html={I.copy} />
                              </button>
                            </div>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="foot">
                {alerts}
                {composer}
                <p className="fine">
                  {claude
                    ? "Claude is AI and can make mistakes. Please double-check responses."
                    : "Codex can make mistakes. Check important info."}
                </p>
              </div>
            </>
          ) : (
            <div className="empty">
              <h1 className="greet">
                {claude && <Icon html={claudeMark(28)} />}
                <span>
                  {app
                    ? "Change " + app.name
                    : claude
                      ? hello()
                      : "What are you working on?"}
                </span>
              </h1>
              {alerts}
              {composer}
              <p className="hint">
                {app
                  ? "The agent updates this app, reloads the page and checks the result."
                  : "Ask about this page or describe a change. Say “keep it” to run it on every visit."}
              </p>
            </div>
          )}
        </div>
      </main>
      <div id="more" popover="auto">
        <ul>
          <li>
            <button
              type="button"
              title={
                scripts
                  ? "Select an element on the page"
                  : "Turn on Allow User Scripts to select elements"
              }
              disabled={!scripts}
              onClick={() => {
                close("more");
                void togglePick();
              }}
            >
              <Icon html={I.page} />
              <span>
                {picking ? "Stop picking" : "Pick something on the page"}
              </span>
            </button>
          </li>
        </ul>
      </div>
      <div id="models" popover="auto">
        <h2>Answer with</h2>
        <ul>
          {(["claude", "codex"] as const).map((p) => (
            <li key={p}>
              <button
                type="button"
                aria-pressed={p === provider}
                onClick={() => {
                  close("models");
                  if (p !== provider) setProvider(p);
                }}
              >
                <span>{providerName[p]}</span>
                {p === provider && <Icon html={I.check} />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

function hello() {
  const h = new Date().getHours();
  return h < 5 || h >= 18
    ? "Good evening"
    : h < 12
      ? "Good morning"
      : "Good afternoon";
}

export function ScriptsBanner() {
  return (
    <div id="warn" role="note">
      <span>
        Cotools can’t change pages yet. Turn on “Allow User Scripts”.
      </span>
      <button
        className="btn small press"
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
      <Head
        title="Chat history"
        left={<BackButton onClick={back} title="Back to chat" />}
      />
      <main id="view">
        <div className="plain">
          {!chats.length && <p className="note">Your chats will appear here.</p>}
          {chats.length > 0 && (
            <div className="panel-card group">
              {chats.map((c) => (
                <ChatRow
                  key={c.id}
                  chat={c}
                  app={apps.find((a) => a.id === c.appId)}
                  open={open}
                  remove={remove}
                />
              ))}
            </div>
          )}
        </div>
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
    <div className="item">
      <button type="button" className="t" onClick={() => open(chat.id)}>
        <b>{chat.title}</b>
        <small>
          {app ? app.name + " · " : ""}
          {providerName[chat.provider]}
          {chat.updatedAt
            ? " · " + new Date(chat.updatedAt).toLocaleDateString()
            : ""}
        </small>
      </button>
      {remove && (
        <button
          type="button"
          className="ib"
          title="Remove from history"
          aria-label="Remove from history"
          onClick={() => remove(chat.id)}
        >
          <Icon html={I.x} />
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
    <button
      type="button"
      className="ib"
      title={title}
      aria-label={title}
      onClick={onClick}
    >
      <Icon html={I.left} />
    </button>
  );
}
