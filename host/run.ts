import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { sessionPattern, type Event, type Request } from "../shared/protocol";

export type Turn = Extract<Request, { type: "send" }>;
export type Emit = (event: Event) => void;
export type McpServer = {
  command: string;
  args: string[];
  env: Record<string, string>;
};
type Output = {
  session: (id: unknown) => void;
  append: (text: string) => void;
  activity: (name: string, input?: unknown) => void;
  hasText: () => boolean;
  complete: (fallback?: string) => void;
};

// Pick the most telling argument of a tool call for the progress line.
export function describe(input: unknown) {
  if (!input || typeof input !== "object") return undefined;
  const fields = input as Record<string, unknown>;
  for (const key of [
    "url",
    "action",
    "name",
    "command",
    "click",
    "selector",
    "code",
    "js",
    "query",
    "file_path",
    "path",
    "pattern",
    "description",
    "prompt",
  ]) {
    const value = fields[key];
    if (typeof value === "string" && value.trim())
      return value.trim().replace(/\s+/g, " ").slice(0, 160);
    if (Array.isArray(value) && typeof value[0] === "string")
      return value.join(" ").slice(0, 160);
  }
  return undefined;
}

export async function run(
  binary: string,
  args: string[],
  prompt: string,
  turn: Turn,
  emit: Emit,
  signal: AbortSignal,
  consume: (event: Record<string, unknown>, output: Output) => void,
  diagnose?: (stderr: string) => string | undefined,
) {
  if (signal.aborted) return;
  // A package-manager launcher can start another process for the CLI. On
  // macOS, stop its isolated process group when the tab or panel disconnects.
  const group = process.platform !== "win32";
  const child = spawn(binary, args, {
    detached: group,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  let noticed = false;
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
    const message = noticed ? undefined : diagnose?.(stderr);
    if (message) {
      noticed = true;
      emit({ type: "notice", message });
    }
  });
  const finished = new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(null));
    child.once("close", (code) => resolve(code));
  });
  let timer: NodeJS.Timeout | undefined;
  function terminate(name: NodeJS.Signals) {
    if (group && child.pid) {
      try {
        process.kill(-child.pid, name);
        return;
      } catch {
        /* The process group may already have exited. */
      }
    }
    child.kill(name);
  }
  function stop() {
    if (timer || child.exitCode !== null || child.signalCode !== null) return;
    terminate("SIGTERM");
    timer = setTimeout(() => terminate("SIGKILL"), 1500);
    timer.unref();
  }
  signal.addEventListener("abort", stop, { once: true });
  child.stdin.on("error", () => stop());
  child.stdin.end(prompt);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let text = "";
  let success = false;
  let sessionId = turn.sessionId;
  const output: Output = {
    session(id) {
      if (typeof id !== "string" || !sessionPattern.test(id))
        throw new Error("Invalid session.");
      if (sessionId && sessionId !== id) throw new Error("Unexpected session.");
      if (!sessionId) emit({ type: "session", id });
      sessionId = id;
    },
    append(part) {
      text += part;
      emit({ type: "delta", text: part });
    },
    activity(name, input) {
      emit({ type: "activity", name, detail: describe(input) });
    },
    hasText: () => !!text,
    complete(fallback) {
      if (!text && fallback) output.append(fallback);
      success = true;
    },
  };
  try {
    for await (const line of lines) {
      if (signal.aborted || !line.trim()) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event && typeof event.type === "string") consume(event, output);
    }
    const code = await finished;
    if (!signal.aborted && (code !== 0 || !success || !sessionId)) {
      const detail = stderr.trim().split("\n").slice(-6).join("\n");
      throw new Error(
        detail ||
          (code === null
            ? "The CLI could not start."
            : "Exit code " + code + "."),
      );
    }
  } finally {
    signal.removeEventListener("abort", stop);
    if (child.exitCode === null && child.signalCode === null && !signal.aborted)
      stop();
    await finished;
    clearTimeout(timer);
  }
}
