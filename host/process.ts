import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";

export function launch(
  binary: string,
  args: string[],
  signal: AbortSignal,
  env?: NodeJS.ProcessEnv,
  cwd?: string,
) {
  signal.throwIfAborted();
  // A package-manager launcher can start another process for the CLI. On
  // macOS, stop its isolated process group when the tab or panel disconnects.
  const group = process.platform !== "win32";
  const script = /\.[cm]?js$/i.test(binary);
  const child = spawn(
    script ? process.execPath : binary,
    script ? [binary, ...args] : args,
    {
      windowsHide: true,
      detached: group,
      env,
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  function terminate(name: NodeJS.Signals) {
    if (
      !group &&
      child.pid &&
      child.exitCode === null &&
      process.env.SystemRoot
    ) {
      // The npm entry point may itself launch an agent and MCP processes.
      const result = spawnSync(
        join(process.env.SystemRoot, "System32/taskkill.exe"),
        ["/PID", String(child.pid), "/T", "/F"],
        { windowsHide: true, stdio: "ignore", timeout: 3000 },
      );
      if (result.status === 0) return;
    }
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
    if (timer || closed || !child.pid) return;
    terminate("SIGTERM");
    timer = setTimeout(() => terminate("SIGKILL"), 1500);
    timer.unref();
  }
  signal.addEventListener("abort", stop, { once: true });
  child.once("close", () => {
    closed = true;
    signal.removeEventListener("abort", stop);
    clearTimeout(timer);
  });
  return { child, stop };
}

// Status checks may be run while an agent is working. Bound each probe and
// discard diagnostics, which can contain login details.
export async function probe(
  binary: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
  signal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(12_000);
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const { child, stop } = launch(binary, args, deadline, env);
  child.stdin.on("error", stop);
  child.stdin.end();
  child.stderr.resume();
  let stdout = "";
  child.stdout.setEncoding("utf8").on("data", (text: string) => {
    if (stdout.length <= 64_000) stdout += text;
    if (stdout.length > 64_000) stop();
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  deadline.throwIfAborted();
  if (stdout.length > 64_000 || (code !== 0 && code !== 1))
    throw new Error("Could not check CLI status.");
  return { stdout, code };
}
