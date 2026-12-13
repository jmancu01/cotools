import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { RepairNotice } from "./AppHealth";
import { AppUndo } from "./AppUndo";
import Markdown from "react-markdown";
import { Queue, type Queued } from "./Queue";
import { claudeMark, gptMark, I } from "../../extension/kit.js";
import {
  ModelMenu,
  Connectors,
  label,
  type Settings,
  type Sources,
} from "./settings";
import { useLibrary, ToolPreview, Writing } from "./library";
import type { Approval } from "./builder";
import { copyText } from "../../extension/connect.js";
import type { Selection } from "./state";
import { appKey, type CatalogApp } from "../../shared/catalog";
import type { Picked } from "../../shared/inspection";
import { maxImages, type Image } from "../../shared/protocol";
import { readImage, Thumbs } from "./attachments";
import { connectorStep, Logo, shortName } from "./connectors";
import type { Chat, Part, State } from "./state";
import { highlight, startPick, type PickSession } from "./tools";

export const providerName = { claude: "Claude Code", codex: "Codex" };

export const Icon = ({ html }: { html: string }) => (
  <span className="i" aria-hidden dangerouslySetInnerHTML={{ __html: html }} />
);

// The chats working out of sight. One opens straight away; more are listed.
function Running({
  chats,
  asking,
  open,
}: {
  chats: Chat[];
  asking: string[];
  open: (id: string) => void;
}) {
  if (!chats.length) return null;
  const waiting = chats.find((c) => asking.includes(c.id));
  const one = chats.length === 1 ? chats[0] : undefined;
  const label = waiting
    ? "Needs your answer"
    : one
      ? one.title
      : `${chats.length} running`;
  return (
    <>
      <button
        type="button"
        className="running press"
        data-waiting={waiting ? "" : undefined}
        title={one ? "Still working: " + one.title : "Chats still working"}
        popoverTarget={one ? undefined : "running"}
        onClick={one ? () => open(one.id) : undefined}
      >
        <i aria-hidden="true" />
        <span role="status">{label}</span>
      </button>
      {!one && (
        <div id="running" popover="auto">
          <ul>
            {chats.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => {
                    document.getElementById("running")?.hidePopover();
                    open(c.id);
                  }}
                >
                  <span>{c.title}</span>
                  {asking.includes(c.id) && <small>Needs your answer</small>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

export function Head({
  title,
  left,
  middle,
  children,
}: {
  title?: string;
  left: ReactNode;
  middle?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="phead" data-ui="header">
      {left}
      <h1 id="title">{title}</h1>
      {middle}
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
  tool_guide: { label: "Read app format", icon: I.code },
  save_tool: { label: "Saved app", icon: I.check },
  save_app: { label: "Save request", icon: I.tool },
  check_app: { label: "Checked app", icon: I.tool },
  app_evidence: { label: "Local results", icon: I.text },
  app_rejected: { label: "App not saved", icon: I.x },
  delete_app: { label: "Deleted app", icon: I.x },
  command: { label: "Ran a command", icon: I.chip },
  Bash: { label: "Ran a command", icon: I.chip },
};
// Claude Code loads deferred tools with ToolSearch. It is not a user-visible step.
const hidden = new Set(["ToolSearch"]);
type ToolPart = Extract<Part, { kind: "tool" }>;
const toolName = (part: ToolPart) =>
  part.name.replace(/^mcp__tansy__/, "");
const stepOf = (name: string) => steps[name] ?? { label: name, icon: I.tool };

function Trail({
  parts,
  live,
  account,
}: {
  parts: ToolPart[];
  live: boolean;
  account: string;
}) {
  const [open, setOpen] = useState(false);
  const view = (part: ToolPart) => {
    const name = toolName(part);
    const used = connectorStep(name, account);
    return {
      name,
      used,
      label: used ? `${used.name}: ${used.action}` : stepOf(name).label,
    };
  };
  const labels = [
    ...new Set(
      parts.map((p) => {
        const { used, label } = view(p);
        return used ? "used " + used.name : label;
      }),
    ),
  ];
  const logos = new Map(
    parts.flatMap((p) => {
      const { used } = view(p);
      return used ? [[used.name, used.logo] as const] : [];
    }),
  );
  const label = live
    ? view(parts.at(-1)!).label
    : labels
        .map((l, i) =>
          i ? l[0]!.toLowerCase() + l.slice(1) : l[0]!.toUpperCase() + l.slice(1),
        )
        .join(", ");
  return (
    <div className="trail" data-open={open || undefined}>
      <button
        type="button"
        className="step"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {[...logos].map(([name, logo]) => (
          <Logo key={name} name={name} src={logo} />
        ))}
        <span className={live ? "shine" : undefined}>{label}</span>
        <Icon html={I.right} />
      </button>
      <div className={open ? "fold open" : "fold"}>
        <div>
          <ol>
            {parts.map((part, i) => {
              const { name, used, label } = view(part);
              return (
                <li key={i}>
                  <i>
                    {used ? (
                      <Logo name={used.name} src={used.logo} />
                    ) : (
                      <Icon html={stepOf(name).icon} />
                    )}
                  </i>
                  <div>
                    {label}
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
function Parts({
  parts,
  live,
  account,
}: {
  parts: Part[];
  live: boolean;
  account: string;
}) {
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
      <Trail
        key={i}
        parts={group}
        live={live && i === groups.length - 1}
        account={account}
      />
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
        pre: ({ children }) => <Code>{children}</Code>,
      }}
    >
      {text}
    </Markdown>
  );
}

function CopyButton({ text, label }: { text: () => string; label: string }) {
  const library = useLibrary();
  return (
    <button
      type="button"
      className="ib"
      aria-label={label}
      title={label}
      onClick={(e) =>
        void copyText(e.currentTarget, text()).then((ok) => {
          if (!ok) library.report("Could not copy this.");
        })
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
  );
}

function Code({ children }: { children?: ReactNode }) {
  const block = useRef<HTMLPreElement>(null);
  return (
    <div className="code">
      <pre ref={block}>{children}</pre>
      <CopyButton
        label="Copy code"
        text={() => block.current?.textContent ?? ""}
      />
    </div>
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

// Today, Yesterday, then everything older. Chats arrive newest first.
function byDay<T extends { updatedAt: number }>(chats: T[]) {
  const today = new Date().setHours(0, 0, 0, 0);
  const yesterday = new Date(today - 1).setHours(0, 0, 0, 0);
  const days = new Map<string, T[]>();
  for (const chat of chats) {
    const day =
      chat.updatedAt >= today
        ? "Today"
        : chat.updatedAt >= yesterday
          ? "Yesterday"
          : "Earlier";
    days.set(day, [...(days.get(day) ?? []), chat]);
  }
  return [...days];
}

export function ChatView({
  queue,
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
  removeChat,
  clearChats,
  openChat,
  newChat,
}: {
  windowId: number;
  state: State;
  queue: {
    items: Queued[];
    add: (item: Omit<Queued, "id" | "url">, now?: boolean) => void;
    remove: (id: string) => void;
    move: (id: string, to: number) => void;
    clear: () => void;
    sendNow: (id: string) => void;
  };
  app?: CatalogApp;
  scripts: boolean;
  storageError: boolean;
  send: (
    text: string,
    picks: Picked[],
    retry?: boolean,
    images?: Image[],
  ) => Promise<boolean>;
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
    // Chats waiting on an approval.
    asking: string[];
    answer: (call: Approval, answer: "chat" | "once" | "deny") => void;
    settingsView: () => void;
  };
  openApps: () => void;
  openApp: (id: string) => void;
  removeChat: (id: string) => void;
  clearChats: () => void;
  openChat: (id: string) => void;
  newChat: () => void;
}) {
  const { provider, status, error, running } = state;
  const chat = state.chats.find((c) => c.id === state.active);
  // Only the chat on screen: others can keep working meanwhile.
  const busy = !!state.active && running.includes(state.active);
  const restricted = state.access === "restricted";
  const [draft, setDraft] = useState(options.prefill);
  const [menuOpens, setMenuOpens] = useState(0);
  const { approval, page } = options;
  const activeModel = state.api
    ? undefined
    : options.sources.accounts
        .find((a) => a.id === (state.account ?? provider))
        ?.models.find((m) => (state.model ? m.id === state.model : m.main));
  // The button names the model from its first paint: the last name seen for this
  // choice, or one read from its id, until the account list arrives.
  const nameKey = `modelName:${state.account ?? provider}:${state.model ?? ""}`;
  const shownModel =
    activeModel?.name ||
    (!state.api && localStorage.getItem(nameKey)) ||
    (state.model && modelName(state.model)) ||
    label(state, options.settings);
  // On a first open nothing is known yet: show the name once, rather than swap it.
  const unnamed =
    !state.api &&
    !state.model &&
    !localStorage.getItem(nameKey) &&
    !options.sources.loaded;
  useEffect(() => {
    if (activeModel) localStorage.setItem(nameKey, activeModel.name);
  }, [nameKey, activeModel?.name]);
  useEffect(() => {
    if (options.prefill) setDraft(options.prefill);
  }, [options.prefill]);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  const [away, setAway] = useState(false);
  const [images, setImages] = useState<Image[]>([]);
  const [dropping, setDropping] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState("");
  async function addFiles(files: Iterable<File>) {
    const all = [...files];
    const pictures = all.filter((f) => f.type.startsWith("image/"));
    const read = await Promise.allSettled(
      pictures.slice(0, maxImages).map(readImage),
    );
    const added = read.flatMap((r) =>
      r.status === "fulfilled" ? [r.value] : [],
    );
    setFileError(
      pictures.length < all.length
        ? "Only images can be attached."
        : pictures.length + images.length > maxImages
          ? `You can attach up to ${maxImages} images.`
          : added.length < read.length
            ? "That image could not be read."
            : "",
    );
    setImages((list) => [...list, ...added].slice(0, maxImages));
    input.current?.focus();
  }
  // Anywhere on the panel takes a drop, so a missed target never opens the file instead.
  const drop = useRef(addFiles);
  drop.current = addFiles;
  useEffect(() => {
    const files = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      setDropping(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDropping(false);
    };
    const dropped = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      setDropping(false);
      void drop.current(e.dataTransfer!.files);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", dropped);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", dropped);
    };
  }, []);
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
    observer.observe(el);
    observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [state.active]);
  useEffect(() => {
    follow.current = true;
    if (!busy || document.activeElement === document.body)
      input.current?.focus();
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
    if (last?.role === "user")
      void send(last.text, last.picks ?? [], true, last.images);
  }
  const written = !!draft.trim() || images.length > 0;
  function reset() {
    setDraft("");
    setImages([]);
    setFileError("");
    setPicks([]);
  }
  // While a turn runs, what you write joins the queue. `now` stops the turn and sends it.
  async function submit(now = false) {
    const text = draft.trim();
    if (!written) return;
    follow.current = true;
    if (busy) {
      queue.add({ text, picks, images }, now);
      return reset();
    }
    if (status !== "ready") return;
    if (await send(text, picks, false, images)) reset();
  }
  // Back into the composer, ahead of anything already typed there.
  function edit(item: Queued) {
    queue.remove(item.id);
    setDraft((d) => [item.text, d].filter(Boolean).join("\n"));
    setImages((list) => [...item.images, ...list].slice(0, maxImages));
    setPicks(item.url === page?.url ? item.picks : []);
    input.current?.focus();
  }
  const skin = "tansy";
  const filled = !!chat?.messages.length;
  const needsSetup = status === "offline" && !options.settings.provider && !app && !state.chats.length;
  const alerts = (
    <>
      <RepairNotice fix={(text) => void send(text, [])} />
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
      {fileError && (
        <div className="err" role="alert">
          <p>{fileError}</p>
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
      {app && (
        <div className="revision">
          <button
            type="button"
            className="scope"
            data-ui="chip"
            onClick={() => openApp(appKey(app))}
          >
            <Icon html={I.tool} />
            <span>{app.name}</span>
            <small>
              {app.kind === "site" && !app.enabled && "Paused · "}v{app.version}
            </small>
          </button>
          <AppUndo app={app} busy={busy} />
        </div>
      )}
      {images.length > 0 && (
        <Thumbs
          images={images}
          remove={(index) =>
            setImages((list) => list.filter((_, j) => j !== index))
          }
        />
      )}
      <input
        ref={chooser}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-attach=""
        onChange={(e) => {
          void addFiles(e.target.files ?? []);
          e.target.value = "";
        }}
      />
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
          busy
            ? "Queue a follow-up…"
            : picks.length
            ? picks.length > 1 || picks[0]?.all
              ? "What should happen to these?"
              : "What should change here?"
            : app
              ? "What should change in this app?"
              : filled
                ? "Reply…"
                : "Ask about this page or build an app…"
        }
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onPaste={(e) => {
          const files = [...e.clipboardData.files];
          // Copied text often carries a picture of itself; the text wins.
          if (!files.length || e.clipboardData.getData("text/plain")) return;
          e.preventDefault();
          void addFiles(files);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void submit(e.metaKey || e.ctrlKey);
          }
          // Up in an empty box takes back the last queued message.
          const last = queue.items.at(-1);
          if (e.key === "ArrowUp" && !draft && !images.length && last) {
            e.preventDefault();
            edit(last);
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
            {restricted && !!options.connectors.length && (
              <em>{options.connectors.length}</em>
            )}
          </button>
          {restricted && scripts && page && (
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
          {/* Offline is said once: by the message above when there is one. */}
          {(status === "connecting" || (status === "offline" && !error)) && (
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
            style={unnamed ? { visibility: "hidden" } : undefined}
            disabled={busy}
          >
            <i
              className="mark"
              aria-hidden="true"
              dangerouslySetInnerHTML={{
                __html:
                  state.api === "builtin"
                    ? I.chip
                    : (state.api ?? provider) === "anthropic" || (!state.api && provider === "claude")
                      ? claudeMark(14)
                      : gptMark(14),
              }}
            />
            <span>{shownModel}</span>
            <Icon html={I.down} />
          </button>
        </span>
        <span id="go">
          {busy && written && (
            <button
              type="submit"
              className="go press add-queue"
              data-part="send"
              title="Add to queue (Enter). ⌘ Enter sends it now"
              aria-label="Add to queue"
            >
              <Icon html={I.up} />
            </button>
          )}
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
              disabled={
                status !== "ready" || (!draft.trim() && !images.length)
              }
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
        middle={
          <Running
            chats={state.chats.filter(
              (c) => c.id !== state.active && running.includes(c.id),
            )}
            asking={options.asking}
            open={openChat}
          />
        }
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
            onClick={newChat}
          >
            <Icon html={I.edit} />
          </button>
        )}
      </Head>
      <div id="recents" popover="auto">
        {/* The one chat history: every chat, newest first, grouped by day. */}
        <div id="past">
          {!state.chats.length && <p>No chats</p>}
          {byDay(state.chats).map(([day, chats]) => (
            <section key={day}>
              <h2>{day}</h2>
              <ul>
                {chats.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      title={c.title}
                      aria-current={c.id === state.active || undefined}
                      data-running={running.includes(c.id) || undefined}
                      onClick={() => {
                        close("recents");
                        openChat(c.id);
                      }}
                    >
                      {c.title}
                    </button>
                    <button
                      type="button"
                      className="ib"
                      title="Remove from history"
                      aria-label={"Remove " + c.title + " from history"}
                      disabled={running.includes(c.id)}
                      onClick={() => removeChat(c.id)}
                    >
                      <Icon html={I.x} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {state.chats.length > 0 && (
            <button
              type="button"
              className="link"
              onClick={() => {
                close("recents");
                clearChats();
              }}
            >
              Clear all
            </button>
          )}
        </div>
        <nav aria-label="Tansy">
          <button type="button" title="Apps" onClick={openApps}>
            <Icon html={I.tool} />
            Apps
          </button>
          <button type="button" title="Settings" onClick={options.settingsView}>
            <Icon html={I.gear} />
            Settings
          </button>
        </nav>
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
                onClickCapture={(e) => {
                  if ((e.target as Element).closest("[aria-expanded], summary"))
                    follow.current = false;
                }}
                onScroll={(e) => {
                  const m = e.currentTarget;
                  follow.current =
                    m.scrollHeight - m.scrollTop - m.clientHeight < 60;
                  setAway(!follow.current);
                }}
              >
                <div id="messages" role="log" aria-label="Conversation">
                  {chat.messages.map((m, i) => {
                    if (m.role === "user")
                      return (
                        <div key={i} className="turn user">
                          {m.images && <Thumbs images={m.images} />}
                          {m.text && (
                            <p
                              className="me"
                              data-ui="message"
                              data-from="user"
                            >
                              {m.text}
                            </p>
                          )}
                          {m.picks?.length ? (
                            <Picks picks={m.picks} windowId={windowId} />
                          ) : null}
                          <div className="acts">
                            {m.text && (
                              <CopyButton label="Copy" text={() => m.text} />
                            )}
                            <button
                              type="button"
                              className="ib"
                              aria-label="Edit and send again"
                              title="Edit and send again"
                              disabled={busy}
                              onClick={() => {
                                setDraft(m.text);
                                setImages(m.images ?? []);
                                input.current?.focus();
                              }}
                            >
                              <Icon html={I.edit} />
                            </button>
                          </div>
                        </div>
                      );
                    const live =
                      running.includes(chat.id) && i === chat.messages.length - 1;
                    const said = m.parts
                      .flatMap((p) => (p.kind === "text" ? [p.text] : []))
                      .join("\n\n");
                    return (
                      <div key={i} className="turn assistant">
                        <Parts
                          parts={m.parts}
                          live={live}
                          account={chat.account ?? chat.provider}
                        />
                        {live && options.writing && (
                          <Writing text={options.writing} skin={skin} />
                        )}
                        {m.previewId &&
                          (chat.messages
                            .slice(i + 1)
                            .some(
                              (n) =>
                                n.role === "assistant" &&
                                n.previewId === m.previewId,
                            ) ? (
                            <p className="note">Earlier version</p>
                          ) : (
                            <ToolPreview id={m.previewId} skin={skin} />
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
                                  void send("Fix this app error: " + m.fix, [])
                                }
                              >
                                Fix it
                              </button>
                            ) : (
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
                              <CopyButton label="Copy" text={() => said} />
                              {i === chat.messages.length - 1 && (
                                <button
                                  type="button"
                                  className="ib"
                                  title="Try again"
                                  aria-label="Try again"
                                  disabled={busy}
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
                {away && (
                  <button
                    type="button"
                    className="latest"
                    aria-label="Jump to latest"
                    title="Jump to latest"
                    onClick={() => {
                      follow.current = true;
                      setAway(false);
                      log.current?.scrollTo({ top: log.current.scrollHeight });
                    }}
                  >
                    <Icon html={I.down} />
                  </button>
                )}
                {alerts}
                <Queue
                  items={queue.items}
                  busy={busy}
                  remove={queue.remove}
                  edit={edit}
                  sendNow={queue.sendNow}
                  move={queue.move}
                  clear={queue.clear}
                />
                {composer}
              </div>
            </>
          ) : needsSetup ? (
            <div className="empty">
              <h1 className="greet">Get started with Tansy</h1>
              <button className="btn press" onClick={openApps}>Browse apps and templates</button>
              <button className="link" onClick={() => void browser.tabs.create({ url: "welcome.html" })}>
                Choose a model
              </button>
            </div>
          ) : (
            <div className="empty">
              <h1 className="greet">
                <span>
                  {app ? "Edit " + app.name : "What are we shipping?"}
                </span>
              </h1>
              {alerts}
              {composer}
            </div>
          )}
        </div>
      </main>
      <div
        id="more"
        popover="auto"
        onBeforeToggle={(e) => {
          if (e.newState === "open") setMenuOpens((n) => n + 1);
        }}
      >
        <ul>
          <li>
            <button
              type="button"
              onClick={() => {
                close("more");
                chooser.current?.click();
              }}
            >
              <Icon html={I.plus} />
              <span>Add images</span>
            </button>
          </li>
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
                if (restricted) options.setAttachment(true);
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
        {provider === "claude" &&
          !state.api &&
          menuOpens > 0 && (
            <Connectors
              key={menuOpens}
              account={state.account ?? "claude"}
              enabled={options.connectors}
              change={restricted ? options.setConnectors : undefined}
            />
          )}
      </div>
      {dropping && <div className="dropzone">Drop images to attach</div>}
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

export function ChatRow({
  chat,
  app,
  open,
  remove,
}: {
  chat: Chat;
  app?: Pick<CatalogApp, "name">;
  open: (id: string) => void;
  remove?: (id: string) => void;
}) {
  const summary = (
    <>
      <b>{chat.title}</b>
      <small>
        {app ? app.name + " · " : ""}
        {label(chat)}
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

// "claude-opus-5-5" reads as "Opus 5.5"; anything else is left as it is.
function modelName(id: string) {
  const [, family, major, minor] =
    id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/) ?? [];
  if (!family) return id;
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${[major, minor].filter(Boolean).join(".")}`;
}
