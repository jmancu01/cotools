import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Palette,
  Check,
  Undo2,
  ScanLine,
  LoaderCircle,
} from "lucide-react";
import {
  channel,
  type Action,
  type PageCommand,
  type PageEvent,
  type Selection,
  type Tool,
} from "../../shared/tools";
import { saveTool } from "../../shared/sites";
import { twitterRetro } from "../../sdk/twitter-retro";
import { summarize } from "./summary";
import { Library } from "./Library";
import type { Provider } from "../../shared/protocol";
import type { Component } from "../../sdk/theme";
import { generate, providerName } from "./generate";

function describe(action: Action) {
  switch (action.kind) {
    case "hide":
      return "Hide the selection";
    case "bold":
      return "Make text bold";
    case "color":
    case "background":
      return (
        <>
          <span className="swatch" style={{ backgroundColor: action.value }} />
          {action.kind === "color" ? "Text" : "Background"} {action.value}
        </>
      );
    case "size":
      return "Text size " + action.value + " px";
    case "badge":
      return "Add the badge “" + action.value + "”";
    case "dismiss":
      return "Add a “" + action.value + "” button to each item";
  }
}
type Stage =
  | "idle"
  | "connecting"
  | "picking"
  | "selected"
  | "generating"
  | "applying"
  | "preview"
  | "saving";
export function Builder({
  close,
  initial,
  provider,
  initialRequest = "",
}: {
  close: () => void;
  initial: "pick" | "theme" | "list";
  provider: Provider;
  initialRequest?: string;
}) {
  const autoRequest = useRef(initialRequest);
  const [lastPrompt, setLastPrompt] = useState("");
  const [previous, setPrevious] = useState<Tool>();
  const candidate = useRef<{
    next: Tool;
    prompt: string;
    previous?: Tool;
    refining: boolean;
  } | null>(null);
  const refining = useRef(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [origin, setOrigin] = useState("");
  const [selection, setSelection] = useState<Selection>();
  const [group, setGroup] = useState(false);
  const [request, setRequest] = useState("");
  const [tool, setTool] = useState<Tool>();
  const [theme, setTheme] = useState(false);
  const [matched, setMatched] = useState<Component[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [count, setCount] = useState(0);
  const port = useRef<ReturnType<typeof browser.tabs.connect> | undefined>(
    undefined,
  );
  const pending = useRef<AbortController | undefined>(undefined);
  const attempt = useRef(0);
  const stopWatching = useRef<(() => void) | undefined>(undefined);
  const target = theme ? null : group ? selection?.similar : selection?.single;
  const preview = stage === "preview" || stage === "saving";
  const summary =
    tool?.target === null && preview
      ? summarize(
          tool.plan,
          matched,
          previous?.target === null ? previous.plan : undefined,
        )
      : null;
  const locked =
    stage === "generating" || stage === "applying" || stage === "saving";
  function disconnect() {
    attempt.current++;
    stopWatching.current?.();
    stopWatching.current = undefined;
    pending.current?.abort();
    const previous = port.current;
    port.current = undefined;
    previous?.disconnect();
  }
  function reset() {
    disconnect();
    setSelection(undefined);
    setTheme(false);
    setName("");
    setLastPrompt("");
    setPrevious(undefined);
    candidate.current = null;
    refining.current = false;
    setMatched([]);
    setTool(undefined);
    setGroup(false);
    setRequest("");
    setStage("idle");
    setError("");
    setNotice("");
  }
  function post(command: PageCommand) {
    if (!port.current) throw new Error("Page disconnected.");
    port.current.postMessage(command);
  }
  async function start(edit?: Tool, wholeSite = false) {
    reset();
    const token = attempt.current;
    if (!wholeSite || edit) autoRequest.current = "";
    setStage("connecting");
    try {
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tab?.id === undefined) throw new Error("No active tab.");
      const tabId = tab.id;
      const [result] = await browser.scripting.executeScript({
        target: { tabId },
        files: ["/page.js"],
      });
      if (token !== attempt.current) return;
      if (!result?.documentId) throw new Error("No document ID.");
      const p = browser.tabs.connect(tabId, {
        name: channel,
        documentId: result.documentId,
      });
      port.current = p;
      p.onDisconnect.addListener(() => {
        void browser.runtime.lastError;
        if (port.current !== p) return;
        reset();
        setError("The page changed. Select an element again.");
      });
      function switched(tab: { tabId: number; windowId: number }) {
        if (
          tab.windowId === tabWindow &&
          tab.tabId !== tabId &&
          port.current === p
        )
          reset();
      }
      const tabWindow = tab.windowId;
      browser.tabs.onActivated.addListener(switched);
      stopWatching.current = () =>
        browser.tabs.onActivated.removeListener(switched);
      p.onMessage.addListener((event: PageEvent) => {
        if (port.current !== p) return;
        switch (event.kind) {
          case "ready":
            setOrigin(event.origin);
            if (edit) {
              if (event.origin !== edit.origin) {
                reset();
                setError("Open " + edit.origin + " to edit this tool.");
                return;
              }
              if (edit.target) setSelection({ single: edit.target });
              else setTheme(true);
              setName(edit.plan.name);
              setTool({ ...edit, version: edit.version ?? 1 });
              setStage("selected");
            } else if (wholeSite) {
              setTheme(true);
              setRequest(autoRequest.current);
              setStage("selected");
            } else {
              setStage("picking");
              post({ kind: "pick" });
            }
            break;
          case "picked":
            setSelection(event.selection);
            setStage("selected");
            break;
          case "cancelled":
            reset();
            break;
          case "preview": {
            const draft = candidate.current;
            if (!draft) return;
            candidate.current = null;
            setPrevious(draft.previous);
            setTool(draft.next);
            setName((name) => name.trim() || draft.next.plan.name);
            setLastPrompt(draft.prompt);
            setRequest("");
            setCount(event.count);
            setMatched(event.matched ?? []);
            setStage("preview");
            break;
          }
          case "error":
            setError(event.message);
            setStage(candidate.current?.refining ? "preview" : "selected");
            candidate.current = null;
            break;
        }
      });
    } catch (failure) {
      if (token === attempt.current) {
        reset();
        const message = (failure as Error).message;
        setError(
          /cannot access|permission|restricted/i.test(message)
            ? "Click the Cotools icon on the page you want to change, then try again. Chrome settings and other protected pages cannot be edited."
            : "Could not connect to this tab. Refresh the page and try again.",
        );
      }
    }
  }
  useEffect(() => {
    if (initial !== "list") void start(undefined, initial === "theme");
    return disconnect;
  }, []);
  useEffect(() => {
    if (stage === "selected" && theme && request && autoRequest.current) {
      autoRequest.current = "";
      void build();
    }
  }, [stage, theme, request]);
  function showPreview(next: Tool, prompt = "") {
    candidate.current = { next, prompt, previous: tool, refining: preview };
    setStage("applying");
    setError("");
    post({ kind: "preview", tool: next });
  }
  async function build() {
    if (target === undefined || !request.trim() || locked) return;
    refining.current = preview;
    setStage("generating");
    setError("");
    const abort = new AbortController();
    pending.current = abort;
    try {
      const definition = await generate(
        target,
        request.trim(),
        tool,
        abort.signal,
        provider,
      );
      if (abort.signal.aborted) return;
      const next = {
        origin,
        ...definition,
        id: tool?.id ?? crypto.randomUUID(),
        version: tool?.version,
      };
      showPreview(next, request.trim());
    } catch (e) {
      if (abort.signal.aborted) return;
      setError((e as Error).message);
      setStage(preview ? "preview" : "selected");
    }
  }
  async function save() {
    if (!tool || !preview) return;
    setStage("saving");
    setError("");
    try {
      if (!name.trim() || /[<>\u0000-\u001f]/.test(name))
        throw new Error("Enter a plain text app name.");
      const named = structuredClone(tool);
      named.plan.name = name.trim();
      await saveTool(named);
      reset();

      setNotice(
        "Saved on " +
          new URL(tool.origin).host +
          ". It will run on future visits.",
      );
    } catch (e) {
      setError((e as Error).message);
      setStage("preview");
    }
  }
  return (
    <>
      <header>
        <button
          title="Back to chat"
          disabled={stage === "saving"}
          onClick={close}
        >
          <ArrowLeft />
        </button>
        {preview ? "Live preview" : stage === "idle" ? "My Apps" : "Build"}
      </header>
      <main className="builder">
        {notice && (
          <p className="saved">
            <Check />
            {notice}
          </p>
        )}
        {error && <div role="alert">{error}</div>}
        {stage === "idle" ? (
          <>
            {autoRequest.current && error && (
              <button onClick={() => start(undefined, true)}>
                Retry preview
              </button>
            )}
            <Library start={start} />
          </>
        ) : stage === "connecting" ? (
          <p>Connecting to this page…</p>
        ) : stage === "generating" || stage === "applying" ? (
          <>
            <small>{origin}</small>
            {request.trim() && (
              <div className="requestBubble">{request.trim()}</div>
            )}
            <div role="status" className="progress">
              <LoaderCircle size={17} />
              {stage === "generating"
                ? "Preparing your preview…"
                : "Applying changes…"}
            </div>
            {stage === "generating" && (
              <button
                onClick={() => {
                  pending.current?.abort();
                  setStage(refining.current ? "preview" : "selected");
                }}
              >
                Stop generating
              </button>
            )}
          </>
        ) : stage === "picking" ? (
          <>
            <ScanLine size={38} />
            <h1>Pick an element</h1>
            <p>
              Hover over the page and click a highlighted element. Press ↑ to
              select its parent, ↓ to return, or Esc to exit.
            </p>
            <button onClick={reset}>Cancel selection</button>
          </>
        ) : (
          target !== undefined && (
            <>
              <small>{origin}</small>
              {lastPrompt && preview && (
                <div className="requestBubble">{lastPrompt}</div>
              )}
              <h2>
                {preview
                  ? "Changes on this page"
                  : (tool?.plan.name ??
                    (theme
                      ? "Design a site theme"
                      : "Customize your selection"))}
              </h2>

              {target === null ? (
                preview ? null : (
                  <div className="themeLabel">
                    <Palette size={16} />
                    Whole site
                  </div>
                )
              ) : (
                <div className="target">
                  <span>Selection</span>
                  {selection?.similar && !preview ? (
                    <select
                      aria-label="Apply to"
                      disabled={locked}
                      value={group ? "similar" : "one"}
                      onChange={(e) => setGroup(e.target.value === "similar")}
                    >
                      <option value="one">This element</option>
                      <option value="similar">
                        All {selection.similar.count} similar elements
                      </option>
                    </select>
                  ) : (
                    <span>{preview ? count : target.count} matched</span>
                  )}
                </div>
              )}
              {summary && (
                <section aria-label="Change summary" className="summary">
                  <ul>
                    {summary.lines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  {summary.missing && (
                    <small>Not found on this page — {summary.missing}.</small>
                  )}
                </section>
              )}
              {tool?.target && (
                <ul className="actions">
                  {tool.plan.actions.map((a) => (
                    <li key={a.kind}>{describe(a)}</li>
                  ))}
                </ul>
              )}
              {preview ? (
                <>
                  <label>
                    App name
                    <input
                      aria-label="App name"
                      maxLength={60}
                      value={name}
                      disabled={locked}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <small>
                    Save to run automatically on future visits.{" "}
                    {tool?.target &&
                      tool.plan.actions.some((a) => a.kind === "dismiss") &&
                      "Dismissals made during preview are temporary."}
                  </small>
                  <button
                    className="primary"
                    disabled={locked || !name.trim()}
                    onClick={save}
                  >
                    <Check />
                    Save on this site
                  </button>
                  <form
                    className="refine"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void build();
                    }}
                  >
                    <textarea
                      aria-label="Refine preview"
                      placeholder="What else should change?"
                      disabled={locked}
                      rows={2}
                      maxLength={3000}
                      value={request}
                      onChange={(e) => setRequest(e.target.value)}
                      onKeyDown={(e) => {
                        if (
                          e.key === "Enter" &&
                          !e.shiftKey &&
                          !e.nativeEvent.isComposing
                        ) {
                          e.preventDefault();
                          void build();
                        }
                      }}
                    />
                    <button disabled={!request.trim() || locked} type="submit">
                      Update preview
                    </button>
                  </form>
                  <button
                    disabled={locked}
                    onClick={() => {
                      post({ kind: "reset" });
                      setStage("selected");
                      setError("");
                    }}
                  >
                    <Undo2 />
                    Undo and refine
                  </button>
                </>
              ) : (
                <>
                  <label htmlFor="change">
                    {tool ? "What should change?" : "What should this do?"}
                  </label>
                  <textarea
                    id="change"
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        void build();
                      }
                    }}
                    rows={4}
                    autoFocus
                    maxLength={3000}
                    disabled={locked}
                    placeholder={
                      theme
                        ? "Give this site a light blue header, classic typography and rounded buttons…"
                        : "Add a button to dismiss each product…"
                    }
                    value={request}
                    onChange={(e) => setRequest(e.target.value)}
                  />
                  <p>
                    {theme
                      ? "Describe the layout, fonts, colors and components you want to change together."
                      : "Change colors, size or weight, add badges, hide items or make them dismissible."}
                  </p>
                  <button
                    className="primary"
                    disabled={!request.trim()}
                    onClick={build}
                  >
                    Generate preview
                  </button>
                  {theme && !tool && !locked && origin === "https://x.com" && (
                    <button
                      className="secondary"
                      onClick={() =>
                        showPreview({
                          id: crypto.randomUUID(),
                          origin,
                          target: null,
                          plan: twitterRetro,
                        })
                      }
                    >
                      <Palette />
                      Preview Twitter Retro
                    </button>
                  )}
                  <small>
                    {providerName[provider]} receives your request
                    {theme ? "" : ", tag and match count"} and any previous
                    plan. Page text and URLs stay in Chrome.
                  </small>
                </>
              )}
              <button
                disabled={stage === "saving"}
                onClick={initialRequest ? close : reset}
              >
                Discard changes
              </button>
            </>
          )
        )}
      </main>
    </>
  );
}
