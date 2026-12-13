import { complete, decide } from "../../extension/ai.js";
import {
  systemPrompt,
  extractTool,
  connectorPrompt,
  proseOf,
} from "../../extension/prompt.js";
import { readPage } from "../../extension/page.js";
import { parseTool } from "../../extension/parse.js";
import { siteNotes } from "../../extension/sites.js";
import { describePicks, type Picked } from "../../shared/inspection";
import { command, type Tool } from "./library";
import { shortName, type Settings } from "./settings";
import type { Action, Chat } from "./state";
import type { AssistantEvent } from "../../shared/protocol";
import { loadToolUI } from "./tool-ui";

export type Approval = Extract<AssistantEvent, { type: "approve" }>;
export type Attachment = { page: boolean; connectors: string[] };
type Options = {
  id: string;
  chat?: Chat;
  text: string;
  picks: Picked[];
  toolId?: string;
  settings: Settings;
  attachment: Attachment;
  page: { tabId: number; url: string; title: string; host: string } | null;
  allowed: Set<string>;
  signal: AbortSignal;
  dispatch: (action: Action) => void;
  approval: (call: Approval) => void;
  writing: (text: string) => void;
};
export const grantKey = (call: Approval) =>
  JSON.stringify([call.connector, call.tool]);

// Only include the current page and the most recent version of the tool.
// Neither an API provider nor a generated tool receives a native CLI session.
export async function buildTool(options: Options) {
  const {
    id,
    chat,
    text,
    picks,
    toolId,
    settings,
    attachment,
    signal,
    dispatch,
    allowed,
    approval,
    writing,
  } = options;
  const { tools } = await command<{ tools: Record<string, Tool> }>("status");
  const tool = toolId ? tools[toolId] : undefined;
  const page = attachment.page ? options.page : null;
  const context = [];
  if (tool) context.push(`<current_tool>\n${tool.html}\n</current_tool>`);
  if (page) {
    const outline = await readPage(page);
    signal.throwIfAborted();
    dispatch({ type: "activity", name: "Read " + page.host });
    context.push(
      `<page url=${JSON.stringify(page.url)} title=${JSON.stringify(page.title)}>\n${outline}\n</page>`,
    );
  }
  if (page && picks.length) {
    const safe = picks.map((p) => {
      const u = new URL(p.url);
      const url = u.origin + u.pathname;
      if (url !== page.url)
        throw new Error("The page changed. Pick the elements again.");
      return { ...p, url };
    });
    context.push(...describePicks(safe));
  }
  const messages = (chat?.messages ?? []).flatMap((m) => {
    if (m.role === "user") return [{ role: "user", content: m.text }];
    const content = m.parts
      .map((p) => (p.kind === "text" ? p.text : ""))
      .join("")
      .trim();
    return content ? [{ role: "assistant", content }] : [];
  });
  messages.push({ role: "user", content: [...context, text].join("\n\n") });
  const connectors =
    settings.provider === "claude-code" ? attachment.connectors : [];
  const ui = await loadToolUI();
  const system =
    systemPrompt(ui.icons) +
    siteNotes(page?.host) +
    (connectors.length ? connectorPrompt(connectors.map(shortName)) : "");
  let streamed = "",
    shown = "";
  function onEvent(event: AssistantEvent) {
    if (signal.aborted) return;
    if (event.type === "approve") {
      if (event.readOnly && allowed.has(grantKey(event)))
        void decide(settings, event.id, true).catch(() => {
          if (!signal.aborted) approval(event);
        });
      else approval(event);
    }
    if (event.type === "text") {
      streamed += event.text;
      const prose = proseOf(streamed);
      if (prose.startsWith(shown) && prose.length > shown.length) {
        dispatch({ type: "delta", text: prose.slice(shown.length) });
        shown = prose;
      }
      const fence = streamed.search(/```html|<!--\s*toolsmith/i);
      if (fence >= 0) writing(streamed.slice(fence));
    }
  }
  const live = { signal, connectors, onEvent };
  signal.throwIfAborted();
  let reply: string = await complete(settings, system, messages, live);
  signal.throwIfAborted();
  if (!reply?.trim()) throw new Error("The model returned an empty response.");
  let { html, note } = extractTool(reply);
  if (!html) {
    dispatch({ type: "built", id, text: reply.trim() });
    return;
  }
  try {
    parseTool(html);
  } catch (e) {
    dispatch({ type: "activity", name: "Repairing the tool" });
    streamed = "";
    writing("");
    reply = await complete(
      settings,
      system,
      [
        ...messages,
        { role: "assistant", content: reply },
        {
          role: "user",
          content: `That did not load: ${(e as Error).message} Send the whole corrected tool.`,
        },
      ],
      live,
    );
    ({ html, note } = extractTool(reply));
    if (!html) throw new Error("The corrected reply did not include a tool.");
    parseTool(html);
  }
  signal.throwIfAborted();
  // A matching name is not permission to overwrite an unrelated tool.
  // Folder sync owns the file version. Chat edits create a separate local copy.
  const original = tool?.source === "cli" ? undefined : tool;
  const saved = await command<{ id: string }>("save", {
    id: original?.id,
    html,
    updatedAt: original?.updatedAt,
  });
  dispatch({
    type: "activity",
    name: original
      ? "Updated the tool"
      : tool
        ? "Saved a copy"
        : "Created a tool",
  });
  dispatch({
    type: "built",
    id,
    toolId: saved.id,
    text: note || "Ready to review.",
  });
}
