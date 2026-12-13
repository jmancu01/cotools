import { agentEnv } from "./assistant.mjs";
import { imageFiles } from "./images.mjs";
import { probe } from "./process";
import type { Event } from "../shared/protocol";
import { run, type Emit, type McpServer, type Turn } from "./run";

export async function detect(
  binary: string,
  signal?: AbortSignal,
  account?: string,
): Promise<Event> {
  const env = account ? agentEnv(account) : undefined;
  const version = await probe(binary, ["--version"], env, signal);
  if (version.code !== 0) throw new Error("Could not check CLI version.");
  const result = await probe(binary, ["login", "status"], env, signal);
  return {
    type: "status",
    provider: "codex",
    signedIn: result.code === 0,
    version: version.stdout.trim().slice(0, 100),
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
  const server = "mcp_servers.tansy.";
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
  if (turn.model) args.push("--model", turn.model);
  if (turn.sessionId) args.push("resume", turn.sessionId);
  const files = turn.images ? imageFiles(turn.images) : undefined;
  args.push(...(files?.args ?? []), "-");
  // codex exec has no system prompt flag. The first message carries it and
  // stays in the session history.
  const prompt =
    turn.system && !turn.sessionId
      ? turn.system + "\n\n" + turn.prompt
      : turn.prompt;
  let started = false;
  const done = run(binary, args, prompt, turn, emit, signal, (event, output) => {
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
  return done.finally(() => files?.remove());
}
