import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { openFrame, closeFrame, hasFrame } from "../../extension/frames.js";
import { CAPABILITIES } from "../../extension/capabilities.js";
import { I } from "../../extension/kit.js";

import { BackButton, Head, Icon } from "./Chat";
import { loadToolUI } from "./tool-ui";
import { previewable } from "../../extension/parse.js";
import { mountLibrary } from "../../extension/library.js";

export type Tool = {
  id: string;
  name: string;
  html: string;
  surface: "panel" | "background" | "page";
  source?: string;
  updatedAt: number;
};
type Inventory = {
  tools: Record<string, Tool>;
  running: Record<string, boolean>;
};
type Approval = {
  id: string;
  name: string;
  capabilities: string[];
  updatedAt: number;
};
type RunResult = Approval & {
  needsApproval?: string[];
  token: string;
  tool: object;
  surface: Tool["surface"];
  tabs?: number;
};
export async function command<T = void>(
  type: string,
  fields: object = {},
): Promise<T> {
  const result = await browser.runtime.sendMessage({ type, ...fields });
  if (!result?.ok)
    throw new Error(result?.error || "The tool service did not respond.");
  return result.result;
}

type Actions = Inventory & {
  run: (id: string) => Promise<boolean>;
  stop: (id: string) => Promise<boolean>;
  edit: (id?: string) => void;
  report: (error: unknown) => void;
};
const Library = createContext<Actions | null>(null);
export const useLibrary = () => useContext(Library)!;

function PermissionDialog({
  approval,
  answer,
}: {
  approval: Approval;
  answer: (allow: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  async function approve() {
    setWaiting(true);
    try {
      const optional = browser.runtime.getManifest().optional_permissions ?? [];
      const permissions = optional.filter((p) =>
        approval.capabilities.includes(p.split(".")[0]!),
      );
      const granted =
        !permissions.length ||
        (await browser.permissions.request({ permissions } as Parameters<
          typeof browser.permissions.request
        >[0]));
      if (!granted)
        throw new Error(
          "Chrome did not grant access. This tool has not started.",
        );
      answer(true);
    } catch (e) {
      setWaiting(false);
      setError((e as Error).message);
    }
  }
  return (
    <dialog
      id="approve"
      ref={ref}
      aria-labelledby="approveName"
      onCancel={() => answer(false)}
    >
      <h2 id="approveName">{approval.name} wants to</h2>
      <ul id="approveList">
        {approval.capabilities.map((c) => (
          <li key={c}>{CAPABILITIES[c as keyof typeof CAPABILITIES]}</li>
        ))}
      </ul>
      <p className="muted">Only allow this for tools you trust.</p>
      {error && <p role="alert">{error}</p>}
      <div className="two-btn">
        <button
          value="no"
          className="btn quiet press"
          onClick={() => answer(false)}
        >
          Cancel
        </button>
        <button
          value="yes"
          disabled={waiting}
          className="btn press"
          onClick={() => void approve()}
        >
          Allow and run
        </button>
      </div>
    </dialog>
  );
}

// Frames stay mounted when the user returns to chat. Only explicit Stop,
// deletion, or closing the panel should discard a running panel tool.
export function LibraryProvider({
  children,
  edit,
  onFailure,
  initialTools,
}: {
  initialTools?: Record<string, Tool>;
  children: ReactNode;
  edit: (id?: string) => void;
  onFailure: (id: string, text: string) => boolean;
}) {
  const [inventory, setInventory] = useState<Inventory>({
    tools: initialTools ?? {},
    running: {},
  });
  const [viewer, setViewer] = useState<string>();
  const stage = useRef<HTMLDivElement>(null);
  const [approval, setApproval] = useState<Approval>();
  const pending = useRef<{
    request: Approval;
    resolve: (allow: boolean) => void;
  } | null>(null);
  const inFlight = useRef(new Set<string>());
  const [notice, setNotice] = useState("");
  const report = useCallback(
    (e: unknown) => setNotice(e instanceof Error ? e.message : String(e)),
    [],
  );
  useEffect(() => {
    if (notice) {
      const id = setTimeout(() => setNotice(""), 5000);
      return () => clearTimeout(id);
    }
  }, [notice]);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++revision.current;
    const next = await command<Inventory>("status");
    if (id === revision.current) setInventory(next);
  }, []);
  function answer(request: Approval, allow: boolean) {
    // Chrome can answer a permission prompt after the user cancelled our dialog.
    if (pending.current?.request !== request) return;
    pending.current.resolve(allow);
    pending.current = null;
    setApproval(undefined);
  }
  async function run(id: string, show = true) {
    if (inFlight.current.has(id) || pending.current) return false;
    if (hasFrame(id)) {
      if (show) setViewer(id);
      return true;
    }
    inFlight.current.add(id);
    try {
      let result = await command<RunResult>("run", { id });
      if (result.needsApproval) {
        // Another run can request a permission while this command is in flight.
        if (!show || pending.current) return false;
        const request = {
          id,
          name: inventory.tools[id]?.name || result.name || "This tool",
          capabilities: result.needsApproval,
          updatedAt: result.updatedAt,
        };
        const allowed = await new Promise<boolean>((resolve) => {
          pending.current = { request, resolve };
          setApproval(request);
        });
        if (!allowed) return false;
        await command("approve", request);
        result = await command<RunResult>("run", {
          id,
          updatedAt: request.updatedAt,
        });
        if (result.needsApproval)
          throw new Error("The tool changed. Review its permissions again.");
      }
      if (result.surface === "panel") {
        const frame = openFrame(stage.current!, id, result.token, result.tool);
        frame.dataset.tool = id;
        frame.hidden = !show;
        if (show) setViewer(id);
      } else if (result.surface === "page" && !result.tabs)
        report("On. Open or reload a matching website.");
      else if (result.surface === "background")
        report("Running in the background.");
      return true;
    } catch (e) {
      report(e);
      return false;
    } finally {
      inFlight.current.delete(id);
      void refresh().catch(report);
    }
  }
  async function stop(id: string) {
    try {
      await command("stop", { id });
      closeFrame(id);
      await refresh();
      return true;
    } catch (e) {
      report(e);
      return false;
    }
  }
  const latest = useRef({ run, viewer, onFailure });
  latest.current = { run, viewer, onFailure };
  useEffect(() => {
    void refresh().catch(report);
    const receive = (m: any) => {
      if (m?.to !== "panel") return;
      if (m.type === "stopped") {
        closeFrame(m.id);
        setViewer((id) => (id === m.id ? undefined : id));
      }
      if (m.type === "reloaded" && hasFrame(m.id)) {
        closeFrame(m.id);
        void latest.current.run(m.id, latest.current.viewer === m.id);
      }
      if (["changed", "stopped", "reloaded"].includes(m.type))
        void refresh().catch(report);
      if (
        m.type === "log" &&
        m.entry.level === "error" &&
        !latest.current.onFailure(m.entry.id, m.entry.message)
      )
        report(m.entry.message);
    };
    browser.runtime.onMessage.addListener(receive);
    return () => browser.runtime.onMessage.removeListener(receive);
  }, [refresh, report]);
  useEffect(() => {
    for (const frame of stage.current!.querySelectorAll("iframe"))
      frame.hidden = frame.dataset.tool !== viewer;
  }, [viewer]);
  return (
    <Library.Provider value={{ ...inventory, run, stop, edit, report }}>
      {children}
      <section id="viewer" hidden={!viewer}>
        <Head
          title={inventory.tools[viewer ?? ""]?.name}
          left={
            <BackButton
              title="Close viewer"
              onClick={() => setViewer(undefined)}
            />
          }
        >
          <button
            className="ib"
            title="Change this tool in chat"
            onClick={() => {
              edit(viewer);
              setViewer(undefined);
            }}
          >
            <Icon html={I.edit} />
          </button>
        </Head>
        <div id="stage" ref={stage} />
      </section>
      {approval && (
        <PermissionDialog
          approval={approval}
          answer={(allow) => answer(approval, allow)}
        />
      )}
      {notice && (
        <div id="toasts">
          <div role="alert" className="toast">
            {notice}
          </div>
        </div>
      )}
    </Library.Provider>
  );
}

export function ToolsView({ back }: { back: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const library = useLibrary();
  const latest = useRef(library);
  latest.current = library;
  const update = useRef<ReturnType<typeof mountLibrary> | null>(null);
  useEffect(() => {
    const ui = mountLibrary(
      ref.current!,
      async (action: string, key: string, html?: string) => {
        const { run, stop, running, edit, report } = latest.current;
        try {
          if (action === "template") {
            const { id } = await command<{ id: string }>("save", {
              id: "template:" + key,
              html,
              source: "template",
            });
            await run(id);
          } else if (action === "edit") edit(key);
          else if (action === "delete") await command("remove", { id: key });
          else if (action === "new") edit();
          else if (
            action === "end" ||
            (action === "run" &&
              running[key] &&
              latest.current.tools[key]?.surface !== "panel")
          )
            await stop(key);
          else if (action === "run") await run(key);
        } catch (e) {
          report(e);
        }
      },
      library.report,
    );
    update.current = ui;
    return () => ui.destroy();
  }, []);
  useEffect(
    () => update.current?.render(library.tools, library.running),
    [library.tools, library.running],
  );
  return (
    <>
      <Head
        title="Tools"
        left={<BackButton title="Back to chat" onClick={back} />}
      >
        <button className="ib" title="New tool" onClick={() => library.edit()}>
          <Icon html={I.edit} />
        </button>
      </Head>
      <main id="view" ref={ref} />
    </>
  );
}

// This module also runs in the standalone component gallery. Load the packaged
// copy to preserve its relative preview and stylesheet URLs.
type Block = HTMLElement & {
  stop: () => void;
  html: () => string;
  setRunning: (on: boolean) => void;
};
type BlockModule = {
  toolBlock: (opts: object) => Block;
  writingBlock: (
    skin: string,
  ) => HTMLElement & { update: (text: string) => void };
};
async function blocks() {
  await loadToolUI();
  return import(
    /* @vite-ignore */ new URL("./ui/block.js", location.href).href
  ) as Promise<BlockModule>;
}
export function ToolPreview({ id, skin }: { id: string; skin: string }) {
  const { tools, running, run, stop, report } = useLibrary();
  const tool = tools[id],
    ref = useRef<HTMLDivElement>(null);
  const block = useRef<{ id: string; skin: string; el: Block } | null>(null);
  const latest = useRef({ run, stop });
  latest.current = { run, stop };
  useEffect(() => {
    const node = ref.current;
    const current = block.current;
    // Keep Customize open when this preview saved its own theme.
    if (
      tool &&
      current?.id === id &&
      current.skin === skin &&
      current.el.html() === tool.html
    )
      return;
    current?.el.stop();
    block.current = null;
    if (!tool || !node) return;
    let cancelled = false;
    void blocks()
      .then(({ toolBlock }) => {
        if (cancelled) return;
        const panel = tool.surface === "panel";
        let updatedAt = tool.updatedAt;
        const el = toolBlock({
          html: tool.html,
          skin,
          runLabel: panel ? "Open" : "Run",
          running: !panel && !!running[id],
          previewHeight: "var(--preview-height)",
          onRun: async () => (await latest.current.run(id)) && !panel,
          onStop: () => latest.current.stop(id),
          onTheme: async (_: unknown, html: string) => {
            try {
              const result = await command<{ updatedAt: number }>("save", {
                id,
                html,
                updatedAt,
              });
              updatedAt = result.updatedAt;
            } catch (error) {
              report(error);
            }
          },
        });
        node.append(el);
        block.current = { id, skin, el };
      })
      .catch(report);
    return () => {
      cancelled = true;
    };
  }, [tool?.html, id, skin]);
  useEffect(
    () => () => {
      block.current?.el.stop();
      block.current = null;
    },
    [],
  );
  useEffect(
    () =>
      block.current?.el.setRunning(tool?.surface !== "panel" && !!running[id]),
    [running, id, tool],
  );
  return tool ? (
    <div
      className="tool-preview"
      data-frame={previewable(tool.html)}
      ref={ref}
    />
  ) : (
    <p className="note">Tool unavailable</p>
  );
}
export function Writing({ text, skin }: { text: string; skin: string }) {
  const { report } = useLibrary();
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(text);
  latest.current = text;
  const block = useRef<ReturnType<BlockModule["writingBlock"]> | null>(null);
  useEffect(() => {
    const node = ref.current!;
    let cancelled = false;
    void blocks()
      .then(({ writingBlock }) => {
        if (cancelled) return;
        const el = writingBlock(skin);
        node.append(el);
        block.current = el;
        el.update(latest.current);
      })
      .catch(report);
    return () => {
      cancelled = true;
      block.current?.remove();
    };
  }, [skin]);
  useEffect(() => block.current?.update(text), [text]);
  return <div ref={ref} />;
}
