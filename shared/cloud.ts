import type { BrowserTool } from "./browser-tools";
import type { Image, ToolReply } from "./protocol";

export const maxSteps = 16;
export const maxCalls = 8;
export const maxBodyBytes = 4 * 1024 * 1024;

// Only the current turn carries browser tool results. Never store them in chat history.
export type CloudCall = {
  id: string;
  name: BrowserTool;
  input: Record<string, unknown>;
};
export type CloudRequest = {
  messages: { role: "user" | "assistant"; text: string; images?: Image[] }[];
  steps: { text: string; calls: (CloudCall & { reply: ToolReply })[] }[];
};
export type CloudResult = { calls: CloudCall[]; cost?: number };
export type CloudEvent =
  | { type: "delta"; text: string }
  | ({ type: "done" } & CloudResult)
  | { type: "error"; message: string };

export function cloudEndpoint(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
      ))
  )
    throw new Error(
      "Use an HTTPS or localhost URL without credentials, query or fragment.",
    );
  if (url.pathname === "/") url.pathname = "/api/agent";
  return url.href;
}
