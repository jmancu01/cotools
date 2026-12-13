import {
  parseRequest,
  type Event,
  type Request,
  type Provider,
} from "../shared/protocol";
import { decode, encode } from "./framing";
import * as claude from "./claude";
import * as codex from "./codex";

const [claudePath, codexPath, expectedOrigin, origin] = process.argv.slice(2);
if ((!claudePath && !codexPath) || !expectedOrigin || origin !== expectedOrigin)
  process.exit(1);
const providers = {
  claude: { ...claude, binary: claudePath, name: "Claude Code" },
  codex: { ...codex, binary: codexPath, name: "Codex" },
};
let active: AbortController | undefined;
let ready: Provider | undefined;
let connected = true;

function send(event: Event) {
  if (connected) process.stdout.write(encode(event));
}

function shutdown() {
  connected = false;
  active?.abort();
}
process.stdout.on("error", shutdown);
process.on("SIGTERM", () => {
  shutdown();
  process.stdin.destroy();
});

async function handle(request: Request) {
  if (request.type === "cancel") {
    active?.abort();
    return;
  }
  if (active) {
    send({ type: "error", message: "A request is already running." });
    return;
  }
  const controller = new AbortController();
  active = controller;
  const selected = request.provider ?? "claude";
  const provider = providers[selected];
  const binary = provider.binary;
  try {
    if (request.type === "status") {
      ready = undefined;
      if (!binary) throw new Error("Missing CLI.");
      const status = await provider.detect(binary, controller.signal);
      ready =
        status.type === "status" && status.signedIn ? selected : undefined;
      send(status);
    } else if (ready === selected && binary) {
      await provider.chat(binary, request, send, controller.signal);
      send({ type: controller.signal.aborted ? "cancelled" : "done" });
    } else {
      send({
        type: "error",
        message: "Connect to " + provider.name + " first.",
      });
    }
  } catch {
    if (controller.signal.aborted) send({ type: "cancelled" });
    else
      send({
        type: "error",
        message:
          request.type === "status"
            ? "Could not detect " +
              provider.name +
              ". Check the CLI and run npm run setup again."
            : provider.name +
              " could not finish. Check your login, connection and usage limits, or start a new chat.",
      });
  } finally {
    active = undefined;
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
