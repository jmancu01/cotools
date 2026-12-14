import { connect, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { browserTools } from "../shared/browser-tools";
import type { ToolReply } from "../shared/protocol";

// A minimal MCP stdio server (JSON-RPC, one message per line). Each tool call
// is relayed to the Tansy host, which asks the side panel to execute it.
const socketPath = process.env.TANSY_SOCKET;
const timeout = 5 * 60 * 1000;
let socket: Socket | undefined;
let next = 0;
const waiting = new Map<number, (reply: ToolReply) => void>();

function failure(text: string): ToolReply {
  return { content: [{ type: "text", text }], isError: true };
}

function bridge() {
  if (socket && !socket.destroyed) return socket;
  if (!socketPath) throw new Error("TANSY_SOCKET is not set.");
  const s = connect(socketPath);
  socket = s;
  s.on("error", () => {});
  s.on("close", () => {
    if (socket === s) socket = undefined;
    for (const done of waiting.values())
      done(failure("The Tansy side panel disconnected."));
    waiting.clear();
  });
  createInterface({ input: s, crlfDelay: Infinity }).on("line", (line) => {
    try {
      const reply = JSON.parse(line);
      waiting.get(reply.id)?.({
        content: reply.content,
        isError: reply.isError,
      });
      waiting.delete(reply.id);
    } catch {
      /* Ignore malformed replies. */
    }
  });
  return s;
}

function call(name: string, input: unknown) {
  return new Promise<ToolReply>((resolve) => {
    const id = ++next;
    const timer = setTimeout(() => {
      waiting.delete(id);
      resolve(failure("The browser did not answer within 5 minutes."));
    }, timeout);
    waiting.set(id, (reply) => {
      clearTimeout(timer);
      resolve(reply);
    });
    try {
      bridge().write(
        JSON.stringify({
          id,
          name,
          input,
          token: process.env.TANSY_PIPE_TOKEN,
        }) + "\n",
      );
    } catch (error) {
      waiting.delete(id);
      clearTimeout(timer);
      resolve(failure("Tansy is not connected: " + (error as Error).message));
    }
  });
}

function send(message: object) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

createInterface({ input: process.stdin, crlfDelay: Infinity }).on(
  "line",
  async (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const { id, method, params } = message ?? {};
    const reply = (result: object) => send({ id, result });
    switch (method) {
      case "initialize":
        return reply({
          protocolVersion: params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "tansy", version: "0.2.0" },
          instructions:
            "Use list_apps and save_app for page, panel and background apps. Read tool_guide for SDK apps. For website tasks, work in the Chrome tab selected when the user sent this message. Start with list_controls and inspect. Use run_js for temporary changes. Verify changes with inspect and observe. Use screenshot only for visual details while the target tab is active.",
        });
      case "tools/list":
        return reply({ tools: browserTools });
      case "tools/call":
        return reply(await call(params?.name, params?.arguments ?? {}));
      case "ping":
        return reply({});
      default:
        if (id !== undefined)
          send({ id, error: { code: -32601, message: "Method not found" } });
    }
  },
);
process.stdin.on("end", () => process.exit(0));
