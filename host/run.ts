import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { sessionPattern, type Event, type Request } from "../shared/protocol";

export type Turn = Extract<Request, { type: "send" }>;
export type Emit = (event: Event) => void;
type Output = {
  session: (id: unknown) => void;
  append: (text: string) => void;
  complete: (fallback?: string) => void;
};

export async function run(
  binary: string,
  args: string[],
  turn: Turn,
  emit: Emit,
  signal: AbortSignal,
  consume: (event: Record<string, unknown>, output: Output) => void,
) {
  if (signal.aborted) return;
  // A package-manager launcher can start another process for the CLI. On
  // macOS, stop its isolated process group when the tab or panel disconnects.
  const group = process.platform !== "win32";
  const child = spawn(binary, args, {
    detached: group,
    stdio: ["pipe", "pipe", "ignore"],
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
  child.stdin.end(turn.prompt);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let text = "";
  let success = false;
  let sessionId = turn.sessionId;
  function session(id: unknown) {
    if (typeof id !== "string" || !sessionPattern.test(id))
      throw new Error("Invalid session.");
    if (sessionId && sessionId !== id) throw new Error("Unexpected session.");
    if (!sessionId) emit({ type: "session", id });
    sessionId = id;
  }
  function append(part: string) {
    if (text.length + part.length > 128000)
      throw new Error("Response limit exceeded.");
    text += part;
    emit({ type: "delta", text: part });
  }
  try {
    for await (const line of lines) {
      if (signal.aborted || !line.trim()) continue;
      const event = JSON.parse(line);
      if (!event || typeof event.type !== "string")
        throw new Error("Invalid CLI event.");
      consume(event, {
        session,
        append,
        complete(fallback) {
          if (!text && fallback) append(fallback);
          success = true;
        },
      });
    }
    const code = await finished;
    if (!signal.aborted && (code !== 0 || !success || !text || !sessionId))
      throw new Error("Incomplete turn.");
  } finally {
    signal.removeEventListener("abort", stop);
    if (child.exitCode === null && child.signalCode === null && !signal.aborted)
      stop();
    await finished;
    clearTimeout(timer);
  }
}
