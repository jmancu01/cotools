export const hostName = "com.cotools.bridge";
export const maxPrompt = 16000;
export const sessionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export type Provider = "claude" | "codex";

export type Request =
  | { type: "status"; provider?: Provider }
  | { type: "send"; provider?: Provider; prompt: string; sessionId?: string }
  | { type: "cancel" };

export type Event =
  | { type: "status"; provider: Provider; version: string; signedIn: boolean }
  | { type: "session"; id: string }
  | { type: "delta"; text: string }
  | { type: "done" | "cancelled" }
  | { type: "error"; message: string };

export function parseRequest(input: unknown): Request {
  if (input && typeof input === "object" && "type" in input) {
    if (input.type === "cancel") return { type: "cancel" };
    const provider = "provider" in input ? input.provider : undefined;
    if (provider !== undefined && provider !== "claude" && provider !== "codex")
      throw new Error("Invalid provider.");
    const selection: { provider?: Provider } = provider ? { provider } : {};
    if (input.type === "status") return { type: "status", ...selection };
    if (
      input.type === "send" &&
      "prompt" in input &&
      typeof input.prompt === "string" &&
      input.prompt.trim() &&
      input.prompt.length <= maxPrompt
    ) {
      const sessionId = "sessionId" in input ? input.sessionId : undefined;
      if (
        sessionId === undefined ||
        (typeof sessionId === "string" && sessionPattern.test(sessionId))
      ) {
        return { type: "send", ...selection, prompt: input.prompt, sessionId };
      }
    }
  }
  throw new Error("Invalid request.");
}
