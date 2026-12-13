export const hostName = "com.tansy.bridge";
export const sessionPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export type Provider = "claude" | "codex";
type Selection = { provider?: Provider; account?: string; model?: string };

// A picture attached to a message, base64 without the data: prefix.
export type Image = { data: string; mimeType: string };
export const imageTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const maxImages = 5;

// Separate from "send": these calls never start the browser MCP agent.
export type AssistantRequest =
  | { type: "accounts" }
  | { type: "connectors" | "signout"; account: string }
  | { type: "signin"; provider: Provider; account?: string }
  | {
      type: "complete";
      provider: Provider;
      account: string;
      model?: string;
      system: string;
      messages: {
        role: "user" | "assistant";
        content: string;
        images?: Image[];
      }[];
      connectors: string[];
    };
export type AssistantEvent =
  | { type: "result"; value?: unknown }
  | { type: "text"; text: string }
  | { type: "thinking"; thought?: string }
  | {
      type: "approve";
      id: string;
      connector: string;
      tool: string;
      input: unknown;
      readOnly: boolean;
    };

export type ToolContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };
export type ToolReply = { content: ToolContent[]; isError?: boolean };

export type Request =
  | AssistantRequest
  | { type: "approve"; id: string; allow: boolean }
  | ({ type: "status" } & Selection)
  | ({
      type: "send";
      prompt: string;
      system?: string;
      sessionId?: string;
      images?: Image[];
    } & Selection)
  | { type: "cancel" }
  | ({ type: "toolResult"; id: string } & ToolReply);

export type Event =
  | {
      type: "status";
      provider: Provider;
      version: string;
      signedIn: boolean;
      host?: number;
    }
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

function images(input: unknown): { images?: Image[] } {
  if (input === undefined) return {};
  if (!Array.isArray(input) || input.length > maxImages)
    throw new Error("Invalid images.");
  const list = input.map((image) => {
    if (
      !object(image) ||
      typeof image.mimeType !== "string" ||
      !imageTypes.includes(image.mimeType) ||
      typeof image.data !== "string" ||
      image.data.length > 8_000_000 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)
    )
      throw new Error("Invalid images.");
    return { data: image.data, mimeType: image.mimeType };
  });
  return list.length ? { images: list } : {};
}

export function parseRequest(input: unknown): Request {
  if (!object(input)) throw new Error("Invalid request.");
  if (input.type === "cancel") return { type: "cancel" };
  if (input.type === "accounts") return { type: "accounts" };
  if (
    input.type === "approve" &&
    typeof input.id === "string" &&
    typeof input.allow === "boolean"
  )
    return { type: "approve", id: input.id, allow: input.allow };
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
  const { account, model } = input;
  if (
    account !== undefined &&
    (typeof account !== "string" || !/^(claude|codex)(-\d+)?$/.test(account))
  )
    throw new Error("Invalid account.");
  if (
    model !== undefined &&
    (typeof model !== "string" || !/^[\w][\w.\-[\]]{0,127}$/.test(model))
  )
    throw new Error("Invalid model.");
  if (input.type === "signout" && account) return { type: "signout", account };
  const selection: Selection = provider ? { provider } : {};
  if (account) {
    if (account.split("-")[0] !== (provider ?? "claude"))
      throw new Error("Account does not match provider.");
    selection.account = account;
  }
  if (model) selection.model = model;
  if (input.type === "signin" && provider)
    return { type: "signin", provider, account };
  if (input.type === "connectors" && account && account.startsWith("claude"))
    return { type: "connectors", account };
  if (
    input.type === "complete" &&
    provider &&
    account &&
    typeof input.system === "string"
  ) {
    const connectors = input.connectors ?? [];
    if (
      !Array.isArray(connectors) ||
      !connectors.every((n) => typeof n === "string") ||
      !Array.isArray(input.messages) ||
      !input.messages.length
    )
      throw new Error("Invalid completion.");
    const messages = input.messages.map(
      (m): { role: "user" | "assistant"; content: string; images?: Image[] } => {
        if (
          !object(m) ||
          (m.role !== "user" && m.role !== "assistant") ||
          typeof m.content !== "string"
        )
          throw new Error("Invalid message.");
        return { role: m.role, content: m.content, ...images(m.images) };
      },
    );
    return {
      type: "complete",
      provider,
      account,
      model,
      system: input.system,
      messages,
      connectors,
    };
  }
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
      ...images(input.images),
    };
  }
  throw new Error("Invalid request.");
}
