import { useEffect, useReducer, useRef, useState } from "react";
import { providerName } from "./generate";
import { Builder } from "./Builder";
import { createRoot } from "react-dom/client";
import Markdown from "react-markdown";
import {
  ArrowUp,
  CornerUpLeft,
  History,
  SquarePen,
  Square,
  Trash2,
  X,
  Terminal,
  MousePointer2,
  Palette,
  LayoutGrid,
} from "lucide-react";
import {
  hostName,
  maxPrompt,
  type Provider,
  type Request,
  type Event,
} from "../../shared/protocol";
import { initial, reducer, type State } from "./state";
import "@fontsource-variable/dm-sans/index.css";
import "./style.css";

const askInstruction =
  "Answer briefly in plain language in the user's language. Do not output source code, markup or CSS. For requests to modify the current page, direct the user to Build mode.\n\n";
function App({ saved }: { saved: State }) {
  const [builder, setBuilder] = useState<"pick" | "list" | "theme" | null>(
    null,
  );
  const [mode, setMode] = useState<"build" | "ask">(saved.mode ?? "build");
  const [buildPrompt, setBuildPrompt] = useState("");
  const [state, dispatch] = useReducer(reducer, saved);
  const [draft, setDraft] = useState("");
  const [history, setHistory] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const port = useRef<ReturnType<typeof browser.runtime.connectNative> | null>(
    null,
  );
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLElement>(null);
  const follow = useRef(true);
  const savedTurn = useRef<string | undefined>(undefined);
  const { provider, chats, active, status, busy, error } = state;
  const chat = chats.find((c) => c.id === active);
  const ready = status === "ready";

  function connect() {
    port.current?.disconnect();
    dispatch({ type: "connecting" });
    try {
      const p = browser.runtime.connectNative(hostName);
      port.current = p;
      p.onMessage.addListener((event: Event) => {
        if (port.current !== p) return;
        if (
          event.type === "status" &&
          (event.provider ?? "claude") !== provider
        )
          dispatch({
            type: "error",
            message: "Update the bridge with npm run setup.",
          });
        else dispatch(event);
      });
      p.onDisconnect.addListener(() => {
        void browser.runtime.lastError;
        if (port.current === p) {
          port.current = null;
          dispatch({ type: "offline" });
        }
      });
      p.postMessage({ type: "status", provider } satisfies Request);
    } catch {
      dispatch({ type: "offline" });
    }
  }
  useEffect(() => {
    connect();
    return () => port.current?.disconnect();
  }, [provider]);
  useEffect(() => {
    // Save the session even when the first delta arrives in the same React render.
    const turn = busy ? active + "/" + chat?.sessionId : undefined;
    if (busy && savedTurn.current === turn) return;
    savedTurn.current = turn;
    void browser.storage.local
      .set({ mode, provider, chats, active: active ?? null })
      .then(
        () => setStorageError(false),
        () => setStorageError(true),
      );
  }, [chats, active, busy, provider, mode]);
  useEffect(() => {
    if (follow.current && log.current)
      log.current.scrollTop = log.current.scrollHeight;
  }, [chat, busy, history]);
  useEffect(() => {
    if (!busy && !history) input.current?.focus();
  }, [busy, history, active]);
  function select(id?: string) {
    follow.current = true;
    if (id) setMode("ask");
    dispatch({ type: "select", id });
    setDraft("");
    setHistory(false);
  }
  function send() {
    const prompt = draft.trim();
    if (!prompt || busy || !ready || !port.current) return;
    if (mode === "build") {
      if (prompt.length > 3000) return;
      setBuildPrompt(prompt);
      setBuilder("theme");
      setDraft("");
      return;
    }
    try {
      port.current.postMessage({
        type: "send",
        provider,
        prompt: askInstruction + prompt,
        sessionId: chat?.sessionId,
      } satisfies Request);
      follow.current = true;
      dispatch({ type: "start", id: active ?? crypto.randomUUID(), prompt });
      setDraft("");
    } catch {
      dispatch({ type: "offline" });
    }
  }
  function stop() {
    try {
      port.current?.postMessage({ type: "cancel" } satisfies Request);
    } catch {
      dispatch({ type: "offline" });
    }
  }
  if (builder)
    return (
      <Builder
        provider={provider}
        initial={builder}
        initialRequest={buildPrompt}
        close={() => {
          setBuilder(null);
          setBuildPrompt("");
        }}
      />
    );
  return (
    <>
      <header>
        <img src="/mark.svg" width="26" alt="" />
        Cotools
        <div className="spacer" />
        <button
          title="Page tools"
          aria-label="My Apps"
          className="myApps"
          disabled={busy}
          onClick={() => setBuilder("list")}
        >
          <LayoutGrid /> <span>My Apps</span>
        </button>
        <button
          title={history ? "Close history" : "Chat history"}
          disabled={busy}
          onClick={() => setHistory(!history)}
        >
          {history ? <X /> : <History />}
        </button>
        <button title="New chat" disabled={busy} onClick={() => select()}>
          <SquarePen />
        </button>
      </header>
      {history ? (
        <main className="history">
          <h2>Recent chats</h2>
          <p>
            {chats.length
              ? "Removing a chat here keeps its local CLI session."
              : "Your last 10 chats will appear here."}
          </p>
          {chats.map((c) => (
            <div className="row" key={c.id}>
              <button className="title" onClick={() => select(c.id)}>
                <span>{c.messages[0]?.text}</span>
                <small>{providerName[c.provider ?? "claude"]}</small>
              </button>
              <button
                title="Remove from history"
                onClick={() => dispatch({ type: "remove", id: c.id })}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </main>
      ) : (
        <>
          <main
            ref={log}
            onScroll={(e) => {
              const m = e.currentTarget;
              follow.current =
                m.scrollHeight - m.scrollTop - m.clientHeight < 60;
            }}
          >
            {mode === "ask" && chat ? (
              <div role="log" aria-label="Conversation">
                {chat.messages.map((m, i) => (
                  <article key={i} className={m.role}>
                    {m.role === "user" ? (
                      m.text
                    ) : (
                      <>
                        <strong className="author">
                          <Terminal size={15} />
                          {providerName[provider]}
                        </strong>
                        {m.text ? (
                          <Markdown
                            skipHtml
                            components={{
                              pre: () => (
                                <em>
                                  Code hidden. Switch to Build to preview a
                                  change on this page.
                                </em>
                              ),
                              img: () => null,
                              a: ({ children }) => <span>{children}</span>,
                            }}
                          >
                            {m.text}
                          </Markdown>
                        ) : busy && i === chat.messages.length - 1 ? (
                          <span className="thinking">Thinking…</span>
                        ) : (
                          <em>Response interrupted</em>
                        )}
                      </>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              <section className="welcome">
                <img src="/mark.svg" width="48" alt="" />
                <h1>
                  {mode === "build" ? "What should change?" : "Ask a question"}
                </h1>
                <p>
                  {mode === "build"
                    ? "Describe the change below. You’ll see it on this page before you save it."
                    : "Get a short explanation. Switch to Build to change the page."}
                </p>
                <button className="primary" onClick={() => setBuilder("theme")}>
                  <Palette />
                  Design a site theme
                </button>
                <button onClick={() => setBuilder("pick")}>
                  <MousePointer2 />
                  Select an element
                  <CornerUpLeft className="hint" />
                </button>
                <button onClick={() => setBuilder("list")}>
                  <LayoutGrid />
                  My Apps
                  <CornerUpLeft className="hint" />
                </button>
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
                  <button onClick={connect}>Reconnect</button>
                )}
              </div>
            )}
            <div className="modes" role="group" aria-label="Message mode">
              <button
                disabled={busy}
                aria-pressed={mode === "build"}
                onClick={() => setMode("build")}
              >
                Build
              </button>
              <button
                disabled={busy}
                aria-pressed={mode === "ask"}
                onClick={() => setMode("ask")}
              >
                Ask
              </button>
            </div>
            <div className="composer">
              <textarea
                rows={2}
                ref={input}
                aria-label="Message"
                placeholder={
                  mode === "build"
                    ? "Describe a change to this page…"
                    : "Ask " + providerName[provider] + "…"
                }
                maxLength={
                  mode === "build" ? 3000 : maxPrompt - askInstruction.length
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
                    send();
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
                    onChange={(e) => {
                      dispatch({
                        type: "select",
                        provider: e.target.value as Provider,
                      });
                      follow.current = true;
                    }}
                  >
                    <option value="claude">Claude Code</option>
                    <option value="codex">Codex</option>
                  </select>
                  {!ready &&
                    (status === "connecting" ? "Connecting…" : "Offline")}
                </span>
                {busy ? (
                  <button
                    className="submit"
                    title="Stop response"
                    onClick={stop}
                  >
                    <Square fill="currentColor" size={13} />
                  </button>
                ) : (
                  <button
                    className="submit"
                    title={
                      mode === "build" ? "Preview on page" : "Send message"
                    }
                    disabled={
                      !ready ||
                      !draft.trim() ||
                      (mode === "build" && draft.trim().length > 3000)
                    }
                    onClick={send}
                  >
                    <ArrowUp />
                  </button>
                )}
              </div>
            </div>
          </footer>
        </>
      )}
    </>
  );
}
async function mount() {
  const { chats, active, provider, mode } = await browser.storage.local.get([
    "mode",
    "provider",
    "chats",
    "active",
  ]);
  createRoot(document.getElementById("root")!).render(
    <App
      saved={{
        ...initial,
        mode: mode === "ask" ? "ask" : "build",
        provider:
          (Array.isArray(chats) && chats.some((c) => c.id === active)
            ? chats.find((c) => c.id === active)?.provider
            : provider) === "codex"
            ? "codex"
            : "claude",
        chats: Array.isArray(chats) ? chats : [],
        active: typeof active === "string" ? active : undefined,
      }}
    />,
  );
}
void mount();
