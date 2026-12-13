export const hostName = "com.cotools.bridge";
export const sessionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export type Provider = "claude" | "codex";

export type ToolContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };
export type ToolReply = { content: ToolContent[]; isError?: boolean };

export type Request =
  | { type: "status"; provider?: Provider }
  | {
      type: "send";
      provider?: Provider;
      prompt: string;
      system?: string;
      sessionId?: string;
    }
  | { type: "cancel" }
  | ({ type: "toolResult"; id: string } & ToolReply);

export type Event =
  | { type: "status"; provider: Provider; version: string; signedIn: boolean }
  | { type: "session"; id: string }
  | { type: "delta"; text: string }
  // A tool the agent started, shown in the chat as progress.
  | { type: "activity"; name: string; detail?: string }
  // A browser tool call that the side panel must execute and answer.
  | { type: "tool"; id: string; name: string; input: Record<string, unknown> }
  // A problem the user should fix while the turn continues.
  | { type: "notice"; message: string }
  | { type: "done" | "cancelled" }
  | { type: "error"; message: string };

const object = (input: unknown): input is Record<string, unknown> =>
  !!input && typeof input === "object" && !Array.isArray(input);

function content(input: unknown): ToolContent[] {
  if (!Array.isArray(input)) throw new Error("Invalid tool result.");
  return input.map((part) => {
    if (object(part) && part.type === "text" && typeof part.text === "string")
      return { type: "text", text: part.text };
    if (
      object(part) &&
      part.type === "image" &&
      typeof part.data === "string" &&
      typeof part.mimeType === "string"
    )
      return { type: "image", data: part.data, mimeType: part.mimeType };
    throw new Error("Invalid tool result.");
  });
}

export function parseRequest(input: unknown): Request {
  if (!object(input)) throw new Error("Invalid request.");
  if (input.type === "cancel") return { type: "cancel" };
  if (input.type === "toolResult" && typeof input.id === "string")
    return {
      type: "toolResult",
      id: input.id,
      content: content(input.content),
      isError: input.isError === true,
    };
  const provider = input.provider;
  if (provider !== undefined && provider !== "claude" && provider !== "codex")
    throw new Error("Invalid provider.");
  const selection: { provider?: Provider } = provider ? { provider } : {};
  if (input.type === "status") return { type: "status", ...selection };
  if (
    input.type === "send" &&
    typeof input.prompt === "string" &&
    input.prompt.trim() &&
    (input.system === undefined || typeof input.system === "string") &&
    (input.sessionId === undefined ||
      (typeof input.sessionId === "string" &&
        sessionPattern.test(input.sessionId)))
  ) {
    return {
      type: "send",
      ...selection,
      prompt: input.prompt,
      system: input.system,
      sessionId: input.sessionId,
    };
  }
  throw new Error("Invalid request.");
}
