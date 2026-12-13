import { agentEnv } from "./assistant.mjs";
import { claudeMessage } from "./images.mjs";
import { probe } from "./process";
import { run, type Emit, type McpServer, type Turn } from "./run";
import type { Event } from "../shared/protocol";

export async function detect(
  binary: string,
  signal?: AbortSignal,
  account?: string,
): Promise<Event> {
  const env = account ? agentEnv(account) : undefined;
  const version = await probe(binary, ["--version"], env, signal);
  if (version.code !== 0) throw new Error("Could not check CLI version.");
  // auth status exits with 1 when signed out. Never forward its account metadata.
  const result = await probe(binary, ["auth", "status", "--json"], env, signal);
  return {
    type: "status",
    provider: "claude",
    version: version.stdout.trim().slice(0, 100),
    signedIn: JSON.parse(result.stdout).loggedIn === true,
  };
}

// A user or managed allowedMcpServers list can exclude the Tansy server.
function diagnose(stderr: string) {
  return /blocked by [^\n]*policy: tansy/i.test(stderr)
    ? 'Claude Code blocked the Tansy browser tools. Add {"serverName": "tansy"} to allowedMcpServers in ~/.claude/settings.json, then send your message again.'
    : undefined;
}

export async function chat(
  binary: string,
  turn: Turn,
  emit: Emit,
  signal: AbortSignal,
  mcp: McpServer,
) {
  const config = { mcpServers: { tansy: { type: "stdio", ...mcp } } };
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--dangerously-skip-permissions",
    "--mcp-config",
    JSON.stringify(config),
  ];
  if (turn.system) args.push("--append-system-prompt", turn.system);
  if (turn.model) args.push("--model", turn.model);
  if (turn.sessionId) args.push("--resume", turn.sessionId);
  if (turn.images) args.push("--input-format", "stream-json");
  return run(
    binary,
    args,
    turn.images ? claudeMessage(turn.prompt, turn.images) : turn.prompt,
    turn,
    emit,
    signal,
    (event, output) => {
      if (event.session_id) output.session(event.session_id);
      if (event.type === "stream_event") {
        const stream = event.event as
          | {
              type?: string;
              content_block?: { type?: string };
              delta?: { type?: string; text?: string };
            }
          | undefined;
        // Separate the text of consecutive steps.
        if (
          stream?.type === "content_block_start" &&
          stream.content_block?.type === "text" &&
          output.hasText()
        )
          output.append("\n\n");
        if (
          stream?.delta?.type === "text_delta" &&
          typeof stream.delta.text === "string"
        )
          output.append(stream.delta.text);
      }
      if (event.type === "assistant") {
        const message = event.message as
          | { content?: { type?: string; name?: string; input?: unknown }[] }
          | undefined;
        for (const block of message?.content ?? [])
          if (block.type === "tool_use" && block.name)
            output.activity(block.name, block.input);
      }
      if (event.type === "result") {
        if (event.subtype === "success" && !event.is_error)
          output.complete(
            typeof event.result === "string" ? event.result : undefined,
          );
        else
          throw new Error(
            typeof event.result === "string" && event.result
              ? event.result
              : "Claude Code stopped: " + String(event.subtype),
          );
      }
    },
    diagnose,
  );
}
