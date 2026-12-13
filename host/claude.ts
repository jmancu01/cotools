import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { sessionPattern, type Event, type Request } from "../shared/protocol";

const exec = promisify(execFile);
type Turn = Extract<Request, { type: "send" }>;
type Emit = (event: Event) => void;

export async function detect(binary: string): Promise<Event> {
  const options = { timeout: 12000, maxBuffer: 64000 };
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
  const child = spawn(binary, args, { stdio: ["pipe", "pipe", "ignore"] });
  const finished = new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(null));
    child.once("close", (code) => resolve(code));
  });
  let timer: NodeJS.Timeout | undefined;
  function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    timer = setTimeout(() => child.kill("SIGKILL"), 1500);
    timer.unref();
  }
  signal.addEventListener("abort", stop, { once: true });
  child.stdin.on("error", () => stop());
  child.stdin.end(turn.prompt);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let text = "";
  let success = false;
  let sessionId = turn.sessionId;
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
      if (
        !sessionId &&
        typeof event.session_id === "string" &&
        sessionPattern.test(event.session_id)
      ) {
        sessionId = event.session_id;
        emit({ type: "session", id: event.session_id });
      }
      if (
        event.type === "stream_event" &&
        event.event?.delta?.type === "text_delta" &&
        typeof event.event.delta.text === "string"
      ) {
        append(event.event.delta.text);
      }
      if (
        event.type === "result" &&
        event.subtype === "success" &&
        !event.is_error
      ) {
        if (!text && typeof event.result === "string") append(event.result);
        success = true;
      }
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
