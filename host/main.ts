import { parseRequest, type Event, type Request } from "../shared/protocol";
import { decode, encode } from "./framing";
import { detect, chat } from "./claude";

const [binary = "", expectedOrigin, origin] = process.argv.slice(2);
if (!binary || !expectedOrigin || origin !== expectedOrigin) process.exit(1);
let active: AbortController | undefined;
let ready = false;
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
  try {
    if (request.type === "status") {
      ready = false;
      const status = await detect(binary);
      ready = status.type === "status" && status.signedIn;
      send(status);
    } else if (ready) {
      await chat(binary, request, send, controller.signal);
      send({ type: controller.signal.aborted ? "cancelled" : "done" });
    } else {
      send({ type: "error", message: "Connect to Claude Code first." });
    }
  } catch {
    if (controller.signal.aborted) send({ type: "cancelled" });
    else
      send({
        type: "error",
        message:
          request.type === "status"
            ? "Could not detect Claude Code. Check the CLI and run npm run setup again."
            : "Claude Code could not finish. Check your login, connection and usage limits, or start a new chat.",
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
