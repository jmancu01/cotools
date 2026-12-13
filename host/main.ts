import { fileURLToPath } from "node:url";
import { parseRequest, type Event, type Request } from "../shared/protocol";
import { decode, encode } from "./framing";
import { createBridge } from "./bridge";
import * as claude from "./claude";
import * as codex from "./codex";

const [claudePath, codexPath, expectedOrigin, origin] = process.argv.slice(2);
if ((!claudePath && !codexPath) || !expectedOrigin || origin !== expectedOrigin)
  process.exit(1);
const providers = {
  claude: { ...claude, binary: claudePath, name: "Claude Code" },
  codex: { ...codex, binary: codexPath, name: "Codex" },
};
let turn: AbortController | undefined;
let connected = true;

function send(event: Event) {
  if (!connected) return;
  try {
    process.stdout.write(encode(event));
  } catch {
    // Chrome accepts at most 1 MB per message from a native host.
    if (event.type === "tool")
      bridge.resolve(event.id, {
        content: [{ type: "text", text: "The tool input exceeds 1 MB." }],
        isError: true,
      });
  }
}

const bridge = await createBridge((call) => send({ type: "tool", ...call }));
const mcp = {
  command: process.execPath,
  args: [fileURLToPath(new URL("./mcp.mjs", import.meta.url))],
  env: { COTOOLS_SOCKET: bridge.path },
};

function shutdown() {
  connected = false;
  turn?.abort();
  bridge.failAll("The Cotools side panel closed.");
  bridge.close();
}
process.stdout.on("error", shutdown);
process.on("SIGTERM", () => {
  shutdown();
  process.stdin.destroy();
});

async function handle(request: Request) {
  if (request.type === "cancel") {
    turn?.abort();
    return;
  }
  if (request.type === "toolResult") {
    bridge.resolve(request.id, {
      content: request.content,
      isError: request.isError,
    });
    return;
  }
  const provider = providers[request.provider ?? "claude"];
  if (request.type === "status") {
    try {
      if (!provider.binary) throw new Error("Missing CLI.");
      send(await provider.detect(provider.binary));
    } catch {
      send({
        type: "error",
        message:
          "Could not detect " +
          provider.name +
          ". Check the CLI and run npm run setup again.",
      });
    }
    return;
  }
  if (turn) {
    send({ type: "error", message: "A request is already running." });
    return;
  }
  const controller = new AbortController();
  turn = controller;
  try {
    if (!provider.binary)
      throw new Error(provider.name + " is not installed. Run npm run setup.");
    await provider.chat(provider.binary, request, send, controller.signal, mcp);
    send({ type: controller.signal.aborted ? "cancelled" : "done" });
  } catch (error) {
    if (controller.signal.aborted) send({ type: "cancelled" });
    else
      send({
        type: "error",
        message: provider.name + " failed: " + (error as Error).message,
      });
  } finally {
    bridge.failAll("The turn ended before the browser answered.");
    turn = undefined;
  }
}

try {
  for await (const input of decode(process.stdin)) {
    try {
      void handle(parseRequest(input));
    } catch {
      send({ type: "error", message: "Invalid request." });
    }
  }
} catch {
  process.exitCode = 1;
} finally {
  shutdown();
}
