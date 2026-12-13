export const hostName = "com.cotools.bridge";
export const maxPrompt = 16000;
export const sessionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export type Request =
  | { type: "status" }
  | { type: "send"; prompt: string; sessionId?: string }
  | { type: "cancel" };

export type Event =
  | { type: "status"; version: string; signedIn: boolean }
  | { type: "session"; id: string }
  | { type: "delta"; text: string }
  | { type: "done" | "cancelled" }
  | { type: "error"; message: string };

export function parseRequest(input: unknown): Request {
  if (input && typeof input === "object" && "type" in input) {
    if (input.type === "status" || input.type === "cancel")
      return { type: input.type };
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
        return { type: "send", prompt: input.prompt, sessionId };
      }
    }
  }
  throw new Error("Invalid request.");
}
