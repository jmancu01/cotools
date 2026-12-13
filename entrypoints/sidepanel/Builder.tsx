import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  MousePointer2,
  Trash2,
  Pencil,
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
import { listTools, saveTool, removeTool } from "../../shared/sites";
import { generate } from "./generate";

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
  | "preview"
  | "saving";
export function Builder({
  close,
  autoPick,
}: {
  close: () => void;
  autoPick: boolean;
}) {
  const [stage, setStage] = useState<Stage>("idle");
  const [origin, setOrigin] = useState("");
  const [selection, setSelection] = useState<Selection>();
  const [group, setGroup] = useState(false);
  const [request, setRequest] = useState("");
  const [tool, setTool] = useState<Tool>();
  const [saved, setSaved] = useState<Tool[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [count, setCount] = useState(0);
  const port = useRef<ReturnType<typeof browser.tabs.connect> | undefined>(
    undefined,
  );
  const pending = useRef<AbortController | undefined>(undefined);
  const attempt = useRef(0);
  const stopWatching = useRef<(() => void) | undefined>(undefined);
  const target = group ? selection?.similar : selection?.single;
  const preview = stage === "preview";
  const locked = stage === "generating" || stage === "saving";
  function refresh() {
    void listTools().then(setSaved, () =>
      setError("Could not load your tools."),
    );
  }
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
  async function start(edit?: Tool) {
    reset();
    const token = attempt.current;
    setStage("connecting");
    try {
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tab?.id === undefined) throw new Error();
      const tabId = tab.id;
      const [result] = await browser.scripting.executeScript({
        target: { tabId },
        files: ["/page.js"],
      });
      if (token !== attempt.current) return;
      if (!result?.documentId) throw new Error();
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
              setSelection({ single: edit.target });
              setTool(edit);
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
          case "preview":
            setCount(event.count);
            setStage("preview");
            break;
          case "error":
            setError(event.message);
            setStage("selected");
            break;
        }
      });
    } catch {
      if (token === attempt.current) {
        reset();
        setError(
          "Open a normal web page and click the Cotools toolbar icon on that tab to allow selection.",
        );
      }
    }
  }
  useEffect(() => {
    refresh();
    if (autoPick) void start();
    return disconnect;
  }, []);
  async function build() {
    if (!target || !request.trim() || locked) return;
    setStage("generating");
    setError("");
    const abort = new AbortController();
    pending.current = abort;
    try {
      const plan = await generate(
        target,
        request.trim(),
        tool?.plan,
        abort.signal,
      );
      if (abort.signal.aborted) return;
      const next = {
        origin,
        target,
        plan,
        id: tool?.id ?? crypto.randomUUID(),
      };
      setTool(next);
      post({ kind: "preview", tool: next });
      setRequest("");
    } catch (e) {
      if (abort.signal.aborted) return;
      setError((e as Error).message);
      setStage("selected");
    }
  }
  async function save() {
    if (!tool || !preview) return;
    setStage("saving");
    setError("");
    try {
      await saveTool(tool);
      reset();
      refresh();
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
        Page tools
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
            <h1>Make this page yours</h1>
            <p>
              Select something on the page and describe a change. Try it before
              saving it for the site.
            </p>
            <button className="primary" onClick={() => start()}>
              <MousePointer2 />
              Select an element
            </button>
            {saved.length > 0 && (
              <section>
                <h2>Saved tools</h2>
                {saved.map((item) => (
                  <div className="row" key={item.id}>
                    <div className="toolName">
                      <strong>{item.plan.name}</strong>
                      <small>{item.origin}</small>
                    </div>
                    <button title="Edit tool" onClick={() => start(item)}>
                      <Pencil />
                    </button>
                    <button
                      title="Remove tool"
                      onClick={() =>
                        void removeTool(item).then(refresh, () => {
                          refresh();
                          setError("Could not finish removing the tool.");
                        })
                      }
                    >
                      <Trash2 />
                    </button>
                  </div>
                ))}
              </section>
            )}
          </>
        ) : stage === "picking" || stage === "connecting" ? (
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
          target && (
            <>
              <small>{origin}</small>
              <h2>{tool?.plan.name ?? "Customize your selection"}</h2>
              <div className="target">
                <code>&lt;{target.tag}&gt;</code>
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
              {tool && (
                <ul className="actions">
                  {tool.plan.actions.map((a) => (
                    <li key={a.kind}>{describe(a)}</li>
                  ))}
                </ul>
              )}
              {preview || stage === "saving" ? (
                <>
                  <p>
                    Previewing on this page. Save to run this tool automatically
                    on {origin}.{" "}
                    {tool?.plan.actions.some((a) => a.kind === "dismiss") &&
                      "Dismissals made during preview are temporary."}
                  </p>
                  <button className="primary" disabled={locked} onClick={save}>
                    <Check />
                    Save on this site
                  </button>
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
                    rows={4}
                    autoFocus
                    maxLength={3000}
                    disabled={locked}
                    placeholder="Add a button to dismiss each product…"
                    value={request}
                    onChange={(e) => setRequest(e.target.value)}
                  />
                  <p>
                    Change colors, size or weight, add badges, hide items or
                    make them dismissible.
                  </p>
                  {locked ? (
                    <button
                      onClick={() => {
                        pending.current?.abort();
                        setStage("selected");
                      }}
                    >
                      <LoaderCircle />
                      Stop generating
                    </button>
                  ) : (
                    <button
                      className="primary"
                      disabled={!request.trim()}
                      onClick={build}
                    >
                      Generate preview
                    </button>
                  )}
                  <small>
                    Claude receives your request, the tag, match count and any
                    previous plan. Page text and URLs stay in Chrome.
                  </small>
                </>
              )}
              <button disabled={stage === "saving"} onClick={reset}>
                Discard changes
              </button>
            </>
          )
        )}
      </main>
    </>
  );
}
