import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Event } from "../shared/protocol";
import { run, type Emit, type Turn } from "./run";

const exec = promisify(execFile);
export async function detect(
  binary: string,
  signal?: AbortSignal,
): Promise<Event> {
  const opts = { timeout: 12000, maxBuffer: 64000, signal };
  const { stdout } = await exec(binary, ["--version"], opts);
  // The login command prints account information to stderr. Only inspect its exit code.
  const signedIn = await exec(binary, ["login", "status"], opts).then(
    () => true,
    (error) => {
      if (error.code === 1) return false;
      throw error;
    },
  );
  return {
    type: "status",
    provider: "codex",
    signedIn,
    version: stdout.trim().slice(0, 100),
  };
}

export async function chat(
  binary: string,
  turn: Turn,
  emit: Emit,
  signal: AbortSignal,
) {
  const args = [
    "exec",
    "-c",
    'approval_policy="never"',
    "--json",
    "--sandbox",
    "read-only",
    "--skip-git-repo-check",
    "--ignore-user-config",
    "--ignore-rules",
    "-c",
    'web_search="disabled"',
    "-c",
    "project_doc_max_bytes=0",
    "--disable",
    "shell_tool",
    "--disable",
    "hooks",
    "--disable",
    "plugins",
    "--disable",
    "multi_agent",
    "--disable",
    "memories",
    "--disable",
    "goals",
    "--disable",
    "view_image",
    "--disable",
    "image_generation",
  ];
  if (turn.sessionId) args.push("resume", turn.sessionId);
  args.push("-");
  // exec emits completed messages, which can include progress notes. Forward the
  // final reply only so the generator always sees a single JSON document.
  let finalText = "";
  let started = false;
  return run(binary, args, turn, emit, signal, (event, output) => {
    switch (event.type) {
      case "thread.started":
        output.session(event.thread_id);
        started = true;
        break;
      case "item.completed": {
        const item = event.item as
          { type?: string; text?: string; phase?: string } | undefined;
        if (
          item?.type === "agent_message" &&
          item.phase !== "commentary" &&
          typeof item.text === "string"
        )
          finalText = item.text;
        break;
      }
      case "turn.failed":
        throw new Error("Codex turn failed.");
      case "turn.completed":
        if (!started || !finalText) throw new Error("Incomplete Codex turn.");
        output.complete(finalText);
        break;
    }
  });
}
