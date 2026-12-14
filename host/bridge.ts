import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { once } from "node:events";
import type { ToolReply } from "../shared/protocol";

export type ToolCall = {
  id: string;
  name: string;
  input: Record<string, unknown>;
};

// The CLI starts the MCP server as its own child process. The server reaches
// this host through a private Unix socket or a Windows pipe. The host relays
// each call to the extension service worker over Native Messaging.
export async function createBridge(forward: (call: ToolCall) => void) {
  const directory =
    process.platform === "win32"
      ? undefined
      : mkdtempSync(join(tmpdir(), "tansy-"));
  // Windows pipe names can be enumerated. Require a separate per-host secret.
  const token = directory ? undefined : randomUUID();
  const path = directory
    ? join(directory, "bridge.sock")
    : `\\\\.\\pipe\\tansy-${randomUUID()}`;
  const pending = new Map<string, (reply: ToolReply) => void>();
  const server = createServer((socket) => {
    socket.on("error", () => {});
    createInterface({ input: socket, crlfDelay: Infinity }).on(
      "line",
      (line) => {
        let message: {
          token?: unknown;
          id?: unknown;
          name?: unknown;
          input?: unknown;
        };
        try {
          message = JSON.parse(line);
        } catch {
          return;
        }
        if (token && message?.token !== token) {
          socket.destroy();
          return;
        }
        if (typeof message?.name !== "string") return;
        const id = randomUUID();
        pending.set(id, (reply) => {
          if (!socket.destroyed)
            socket.write(
              JSON.stringify({
                id: message.id,
                content: reply.content,
                isError: reply.isError,
              }) + "\n",
            );
        });
        forward({
          id,
          name: message.name,
          input:
            message.input && typeof message.input === "object"
              ? (message.input as Record<string, unknown>)
              : {},
        });
      },
    );
  });
  server.listen(path);
  await once(server, "listening");
  return {
    path,
    token,
    resolve(id: string, reply: ToolReply) {
      const done = pending.get(id);
      pending.delete(id);
      done?.(reply);
    },
    failAll(message: string) {
      for (const done of pending.values())
        done({ content: [{ type: "text", text: message }], isError: true });
      pending.clear();
    },
    close() {
      server.close();
      if (directory) rmSync(directory, { recursive: true, force: true });
    },
  };
}
export type Bridge = Awaited<ReturnType<typeof createBridge>>;
