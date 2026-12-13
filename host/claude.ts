import { execFile } from "node:child_process";
import { run, type Emit, type Turn } from "./run";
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

export async function chat(
  binary: string,
  turn: Turn,
  emit: Emit,
  signal: AbortSignal,
) {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--restricted",
    "--strict-mcp-config",
    "--tools",
    "",
    "--disallowedTools",
    "mcp__*",
    "--disable-slash-commands",
  ];
  if (turn.sessionId) args.push("--resume", turn.sessionId);
  return run(binary, args, turn, emit, signal, (event, output) => {
    if (event.session_id) output.session(event.session_id);
    if (event.type === "stream_event") {
      const message = event.event as
        { delta?: { type?: string; text?: string } } | undefined;
      if (
        message?.delta?.type === "text_delta" &&
        typeof message.delta.text === "string"
      )
        output.append(message.delta.text);
    }
    if (
      event.type === "result" &&
      event.subtype === "success" &&
      !event.is_error
    ) {
      output.complete(
        typeof event.result === "string" ? event.result : undefined,
      );
    }
  });
}
