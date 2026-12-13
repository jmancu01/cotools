import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

// A small MCP stdio client the fake CLIs use to call the Cotools tools the
// way Claude Code and Codex do.
export async function connectMcp({ command, args = [], env = {} }) {
  const child = spawn(command, args, {
    env: { PATH: process.env.PATH, ...env },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const waiting = new Map();
  let next = 0;
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  });
  function request(method, params) {
    const id = ++next;
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
    );
    return new Promise((resolve, reject) =>
      waiting.set(id, (m) =>
        m.error ? reject(new Error(m.error.message)) : resolve(m.result),
      ),
    );
  }
  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "fake", version: "1" },
  });
  child.stdin.write(
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) +
      "\n",
  );
  const { tools } = await request("tools/list", {});
  return {
    tools: tools.map((t) => t.name),
    call: (name, args = {}) => request("tools/call", { name, arguments: args }),
    close: () => child.stdin.end(),
  };
}

export const textOf = (result) =>
  result.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
