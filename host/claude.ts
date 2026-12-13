import { execFile } from "node:child_process";
import { run, type Emit, type McpServer, type Turn } from "./run";
import { promisify } from "node:util";
import type { Event } from "../shared/protocol";

const exec = promisify(execFile);

export async function detect(
  binary: string,
  signal?: AbortSignal,
): Promise<Event> {
  const options = { timeout: 12000, maxBuffer: 64000, signal };
  const { stdout } = await exec(binary, ["--version"], options);
  // auth status exits with 1 when signed out. Never forward its account metadata.
  const result = await exec(
    binary,
    ["auth", "status", "--json"],
    options,
  ).catch((error) => {
    if (error.code === 1 && error.stdout) return { stdout: error.stdout };
    throw error;
  });
  return {
    type: "status",
    provider: "claude",
    version: stdout.trim().slice(0, 100),
    signedIn: JSON.parse(result.stdout).loggedIn === true,
  };
}

// A user or managed allowedMcpServers list can exclude the Cotools server.
function diagnose(stderr: string) {
  return /blocked by [^\n]*policy: cotools/i.test(stderr)
    ? 'Claude Code blocked the Cotools browser tools. Add {"serverName": "cotools"} to allowedMcpServers in ~/.claude/settings.json, then send your message again.'
    : undefined;
}

export async function chat(
  binary: string,
  turn: Turn,
  emit: Emit,
  signal: AbortSignal,
  mcp: McpServer,
) {
  const config = { mcpServers: { cotools: { type: "stdio", ...mcp } } };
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
  if (turn.sessionId) args.push("--resume", turn.sessionId);
  return run(
    binary,
    args,
    turn.prompt,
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
