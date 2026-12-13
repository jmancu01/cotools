import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppUndo } from "./AppUndo";
import Markdown from "react-markdown";
import { I } from "../../extension/kit.js";
import {
  ModelMenu,
  Connectors,
  shortName,
  label,
  type Settings,
  type Sources,
} from "./settings";
import { useLibrary, ToolPreview, Writing } from "./library";
import type { Approval } from "./builder";
import { copyText } from "../../extension/connect.js";
import { firstAsk } from "../../extension/sites.js";
import type { Selection, Mode } from "./state";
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
    <header className="phead" data-ui="header">
      {left}
      <h1 id="title">{title}</h1>
      <div className="actions" data-part="actions">
        {children}
      </div>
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
const toolName = (part: ToolPart) =>
  part.name.replace(/^mcp__(?:tansy|cotools)__/, "");
const stepOf = (name: string) => steps[name] ?? { label: name, icon: I.tool };

function Trail({ parts, live }: { parts: ToolPart[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  const labels = [...new Set(parts.map((p) => stepOf(toolName(p)).label))];
  const label = live
    ? stepOf(toolName(parts.at(-1)!)).label
    : labels
        .map((l, i) => (i ? l[0]!.toLowerCase() + l.slice(1) : l))
        .join(", ");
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
      <div key={i} className="say" data-ui="response">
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
  options,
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
  send: (text: string, picks: Picked[], retry?: boolean) => Promise<boolean>;
  stop: () => void;
  reconnect: () => void;
  setProvider: (choice: Selection) => void;
  options: {
    settings: Settings;
    sources: Sources;
    prefill: string;
    writing: string;
    page: { tabId: number; host: string; url: string } | null;
    attachment: boolean;
    setAttachment: (b: boolean) => void;
    connectors: string[];
    setConnectors: (names: string[]) => void;
    approval?: Approval;
    answer: (call: Approval, answer: "chat" | "once" | "deny") => void;
    mode: (mode: Mode) => void;
    tools: () => void;
    settingsView: () => void;
  };
  openApps: () => void;
  openApp: (id: string) => void;
  openHistory: () => void;
  openChat: (id: string) => void;
  newChat: () => void;
}) {
  const { provider, status, error, running } = state;
  const chat = state.chats.find((c) => c.id === state.active);
  const busy = !!running;
  const library = useLibrary();
  const tool = library.tools[chat?.toolId ?? state.draftTool ?? ""];
  const building = state.mode === "tool";
  const [draft, setDraft] = useState(options.prefill);
  const [showConnectors, setShowConnectors] = useState(false);
  const { approval, page } = options;
  const activeModel = options.sources.accounts
    .find((a) => a.id === (state.account ?? provider))
    ?.models.find((m) => m.id === state.model);
  useEffect(() => {
    if (options.prefill) setDraft(options.prefill);
  }, [options.prefill]);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    if (follow.current && log.current)
      log.current.scrollTop = log.current.scrollHeight;
  }, [chat, options.writing, approval]);
  useEffect(() => {
    const el = log.current;
    if (!el || !el.firstElementChild) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [state.active]);
  useEffect(() => {
    follow.current = true;
    if (!busy) input.current?.focus();
  }, [busy, state.active]);
  const [picks, setPicks] = useState<Picked[]>([]);
  const [picking, setPicking] = useState<PickSession | null>(null);
  const [pickError, setPickError] = useState("");
  useEffect(() => {
    setPicks([]);
    setPickError("");
  }, [page?.tabId, page?.url]);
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
  function retry() {
    const last = chat?.messages.findLast((m) => m.role === "user");
    if (last?.role === "user") void send(last.text, last.picks ?? [], true);
  }
  async function submit() {
    const text = draft.trim();
    if (!text || busy || status !== "ready") return;
    follow.current = true;
    if (await send(text, picks)) {
      setDraft("");
      setPicks([]);
    }
  }
  const skin = "tansy";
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
      data-ui="ask"
      id="ask"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {building && tool && (
        <button
          type="button"
          className="scope"
          data-ui="chip"
          onClick={options.tools}
        >
          <Icon html={I.tool} />
          <span>{tool.name}</span>
        </button>
      )}
      {app && (
        <div className="revision">
          <button
            type="button"
            className="scope"
            data-ui="chip"
            onClick={() => openApp(app.id)}
          >
            <Icon html={I.tool} />
            <span>{app.name}</span>
            <small>
              {!app.enabled && "Paused · "}v{app.version}
            </small>
          </button>
          <AppUndo app={app} busy={busy} />
        </div>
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
        id="msg"
        aria-label="Message"
        placeholder={
          building && !picks.length
            ? tool
              ? "What should change?"
              : "Describe a tool…"
            : picks.length
              ? picks.length > 1 || picks[0]?.all
                ? "What should happen to these?"
                : "What should change here?"
              : app
                ? "What should change in this app?"
                : filled
                  ? "Reply…"
                  : "Ask about this page…"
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
      <div className="tools" data-part="bar">
        <span id="context">
          <button
            type="button"
            className="ib more"
            data-ui="button"
            data-size="small"
            data-variant="ghost"
            popoverTarget="more"
            aria-label="Add"
            title="Add"
            aria-pressed={!!picking}
          >
            <Icon html={I.plus} />
            {building && !!options.connectors.length && (
              <em>{options.connectors.length}</em>
            )}
          </button>
          {building && scripts && page && (
            <button
              type="button"
              className="ctx"
              data-ui="chip"
              aria-pressed={options.attachment}
              data-use-page=""
              title={
                options.attachment
                  ? "Include this page’s text and layout"
                  : "Page context is off"
              }
              onClick={() => {
                options.setAttachment(!options.attachment);
                setPicks([]);
              }}
            >
              <Icon html={I.page} />
              <span>{page.host}</span>
            </button>
          )}
        </span>
        <span className="grow" data-grow="" />
        <span
          id="pickModel"
          className={status}
          title={state.version}
          role="status"
        >
          {status !== "ready" && (
            <small>{status === "connecting" ? "Connecting…" : "Offline"}</small>
          )}
          <button
            type="button"
            className="model"
            data-ui="button"
            data-size="small"
            data-variant="ghost"
            popoverTarget="models"
            aria-label="AI provider"
            disabled={busy}
          >
            <span>{activeModel?.name || state.model || label(state)}</span>
            <Icon html={I.down} />
          </button>
        </span>
        <span id="go">
          {busy ? (
            <button
              type="button"
              className="go press"
              data-part="send"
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
              data-part="send"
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
            disabled={busy}
          >
            <Icon html={I.side} />
          </button>
        }
      >
        <div className="modes" role="group" aria-label="Chat mode">
          {(["agent", "tool"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={mode === state.mode}
              disabled={busy}
              onClick={() => {
                if (mode !== state.mode) options.mode(mode);
              }}
            >
              {mode === "agent" ? "Browser" : "Build tool"}
            </button>
          ))}
        </div>
        {(filled || app || tool) && (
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
        <nav aria-label="Tansy">
          <button type="button" title="Apps" onClick={openApps}>
            <Icon html={I.tool} />
            Apps
          </button>
          <button type="button" title="Tools" onClick={options.tools}>
            <Icon html={I.code} />
            Tools
          </button>
          <button type="button" title="Settings" onClick={options.settingsView}>
            <Icon html={I.gear} />
            Settings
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
        <div className="chat">
          {filled ? (
            <>
              <div
                className="log"
                data-ui="thread"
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
                          <p className="me" data-ui="message" data-from="user">
                            {m.text}
                          </p>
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
                        {live && options.writing && (
                          <Writing text={options.writing} skin={skin} />
                        )}
                        {m.toolId &&
                          (chat.messages
                            .slice(i + 1)
                            .some(
                              (n) =>
                                n.role === "assistant" && n.toolId === m.toolId,
                            ) ? (
                            <p className="note">Earlier version</p>
                          ) : (
                            <ToolPreview id={m.toolId} skin={skin} />
                          ))}
                        {live && approval && (
                          <div className="ask" data-ui="approval">
                            <p>
                              <b>{shortName(approval.connector)}</b> ·{" "}
                              {approval.tool.replaceAll("_", " ")}
                            </p>
                            <pre>{JSON.stringify(approval.input, null, 2)}</pre>
                            <div>
                              <button
                                className="btn small press"
                                onClick={() => options.answer(approval, "once")}
                              >
                                Allow
                              </button>
                              {approval.readOnly && (
                                <button
                                  className="btn small quiet press"
                                  onClick={() =>
                                    options.answer(approval, "chat")
                                  }
                                >
                                  Allow for this chat
                                </button>
                              )}
                              <button
                                className="btn small quiet press"
                                onClick={() => options.answer(approval, "deny")}
                              >
                                Don’t allow
                              </button>
                            </div>
                          </div>
                        )}
                        {live ? (
                          <p className="step">
                            <span className="shine">Working…</span>
                          </p>
                        ) : m.failed ? (
                          <div className="err" role="alert">
                            <p>{m.failed}</p>
                            {m.fix ? (
                              <button
                                className="btn small"
                                disabled={busy}
                                onClick={() =>
                                  void send("Fix this tool error: " + m.fix, [])
                                }
                              >
                                Fix it
                              </button>
                            ) : (
                              building &&
                              i === chat.messages.length - 1 && (
                                <button
                                  type="button"
                                  className="btn small"
                                  disabled={busy}
                                  onClick={() => retry()}
                                >
                                  Try again
                                </button>
                              )
                            )}
                          </div>
                        ) : m.stopped ? (
                          <p className="step">You stopped this reply</p>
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
                                onClick={(e) =>
                                  void copyText(e.currentTarget, said).then(
                                    (ok) => {
                                      if (!ok)
                                        library.report(
                                          "Could not copy this response.",
                                        );
                                    },
                                  )
                                }
                              >
                                <span className="swap">
                                  <span>
                                    <Icon html={I.copy} />
                                  </span>
                                  <span>
                                    <Icon html={I.check} />
                                  </span>
                                </span>
                              </button>
                              {i === chat.messages.length - 1 && building && (
                                <button
                                  className="ib"
                                  title="Try again"
                                  onClick={retry}
                                >
                                  <Icon html={I.retry} />
                                </button>
                              )}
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
                  {building
                    ? "Review tools before you run them."
                    : "Browser can use local CLI tools without asking."}
                </p>
              </div>
            </>
          ) : (
            <div className="empty">
              <h1 className="greet">
                <span>
                  {building
                    ? tool
                      ? "Edit " + tool.name
                      : "What should we build?"
                    : app
                      ? "Change " + app.name
                      : hello()}
                </span>
              </h1>
              {alerts}
              {composer}
              <p className="hint">
                {building
                  ? "Create a tool for a page, the side panel or the background. Preview it before running."
                  : app
                    ? "The agent updates this app, reloads the page and checks the result."
                    : "Website customizations save automatically. Ask for a preview to try one temporarily."}
              </p>
              {building && !tool && (
                <button type="button" className="link" onClick={options.tools}>
                  Browse templates
                </button>
              )}
              {!building && !app && page && !draft && (
                <button
                  type="button"
                  className="link suggestion"
                  onClick={() => {
                    setDraft(firstAsk(page.host));
                    input.current?.focus();
                  }}
                >
                  {firstAsk(page.host)}
                </button>
              )}
            </div>
          )}
        </div>
      </main>
      <div
        id="more"
        popover="auto"
        onBeforeToggle={(e) => setShowConnectors(e.newState === "open")}
      >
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
                if (building) options.setAttachment(true);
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
        {building && provider === "claude" && !state.api && showConnectors && (
          <Connectors
            account={state.account ?? "claude"}
            enabled={options.connectors}
            change={options.setConnectors}
          />
        )}
      </div>
      <ModelMenu
        settings={options.settings}
        sources={options.sources}
        value={state}
        choose={setProvider}
        openSettings={options.settingsView}
      />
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
      <span>Tansy can’t change pages yet. Turn on “Allow User Scripts”.</span>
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
  clear,
}: {
  chats: Chat[];
  apps: App[];
  back: () => void;
  open: (id: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}) {
  const [confirming, confirmClear] = useState(false);
  return (
    <>
      <Head
        title="Chat history"
        left={<BackButton onClick={back} title="Back to chat" />}
      />
      <main id="view">
        <div className="plain">
          {!chats.length && (
            <p className="note">Your chats will appear here.</p>
          )}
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
          {chats.length > 0 &&
            (confirming ? (
              <div className="two-btn">
                <button
                  className="btn quiet"
                  onClick={() => confirmClear(false)}
                >
                  Cancel
                </button>
                <button className="btn danger" onClick={clear}>
                  Delete all chats
                </button>
              </div>
            ) : (
              <button className="link" onClick={() => confirmClear(true)}>
                Clear chat history
              </button>
            ))}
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
  const summary = (
    <>
      <b>{chat.title}</b>
      <small>
        {app ? app.name + " · " : ""}
        {label(chat)}
        {chat.mode === "tool" ? " · Tool" : ""}
        {chat.updatedAt
          ? " · " + new Date(chat.updatedAt).toLocaleDateString()
          : ""}
      </small>
    </>
  );
  if (!remove)
    return (
      <button data-ui="item" type="button" onClick={() => open(chat.id)}>
        <div>{summary}</div>
      </button>
    );
  return (
    <div className="item">
      <button type="button" className="t" onClick={() => open(chat.id)}>
        {summary}
      </button>
      <button
        type="button"
        className="ib"
        title="Remove from history"
        aria-label="Remove from history"
        onClick={() => remove(chat.id)}
      >
        <Icon html={I.x} />
      </button>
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
