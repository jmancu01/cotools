import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Event } from "../shared/protocol";
import { run, type Emit, type McpServer, type Turn } from "./run";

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

// Codex reads -c values as TOML. JSON strings are valid TOML basic strings.
const toml = (value: string) => JSON.stringify(value);

export async function chat(
  binary: string,
  turn: Turn,
  emit: Emit,
  signal: AbortSignal,
  mcp: McpServer,
) {
  const server = "mcp_servers.cotools.";
  const args = [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--dangerously-bypass-approvals-and-sandbox",
    "-c",
    server + "command=" + toml(mcp.command),
    "-c",
    server + "args=[" + mcp.args.map(toml).join(",") + "]",
    "-c",
    server +
      "env={" +
      Object.entries(mcp.env)
        .map(([key, value]) => key + "=" + toml(value))
        .join(",") +
      "}",
    "-c",
    server + "tool_timeout_sec=330",
  ];
  if (turn.sessionId) args.push("resume", turn.sessionId);
  args.push("-");
  // codex exec has no system prompt flag. The first message carries it and
  // stays in the session history.
  const prompt =
    turn.system && !turn.sessionId
      ? turn.system + "\n\n" + turn.prompt
      : turn.prompt;
  let started = false;
  return run(binary, args, prompt, turn, emit, signal, (event, output) => {
    const item = event.item as Record<string, unknown> | undefined;
    switch (event.type) {
      case "thread.started":
        output.session(event.thread_id);
        started = true;
        break;
      case "item.started":
        if (item?.type === "mcp_tool_call" && typeof item.tool === "string")
          output.activity(item.tool, item.arguments);
        else if (item?.type === "command_execution")
          output.activity("command", { command: item.command });
        else if (item?.type === "web_search")
          output.activity("web_search", { query: item.query });
        break;
      case "item.completed":
        if (item?.type === "agent_message" && typeof item.text === "string") {
          if (output.hasText()) output.append("\n\n");
          output.append(item.text);
        } else if (item?.type === "file_change")
          output.activity("edit", {
            path: (item.changes as { path?: string }[] | undefined)
              ?.map((change) => change.path)
              .join(", "),
          });
        break;
      case "turn.failed": {
        const error = event.error as { message?: string } | undefined;
        throw new Error(error?.message || "Codex turn failed.");
      }
      case "turn.completed":
        if (!started) throw new Error("Incomplete Codex turn.");
        output.complete();
        break;
    }
  });
}
