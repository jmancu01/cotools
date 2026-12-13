// Tools the agent uses to see and change the user's browser. The MCP server
// advertises them and the side panel executes them in the active tab.
export const browserTools = [
  {
    name: "screenshot",
    description:
      "Capture the visible part of the user's active browser tab as an image. Use it to see the page before acting and to verify every change you make.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "run_js",
    description:
      "Run JavaScript in the active tab's top frame and return the result as text. The code is the body of an async function: use `return` (or pass a single expression) to send back a value; DOM elements are returned as HTML. Use it to inspect the DOM, click, type, scroll or change the page. Changes made this way are temporary and disappear when the page reloads.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string", description: "JavaScript to run." },
        world: {
          type: "string",
          enum: ["USER_SCRIPT", "MAIN"],
          description:
            "USER_SCRIPT (default) shares the DOM but not the page's JavaScript globals and ignores the page's CSP. MAIN runs alongside the page's own scripts and can read their globals.",
        },
      },
      required: ["code"],
    },
  },
  {
    name: "navigate",
    description:
      "Open a URL in the active tab, or go back, forward or reload. Waits until the page has loaded.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        action: { type: "string", enum: ["back", "forward", "reload"] },
      },
    },
  },
  {
    name: "list_apps",
    description:
      "List the saved apps with their full CSS and JavaScript. An app is CSS and/or JavaScript that Chrome injects automatically into every page that matches its URL patterns, on every visit.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "save_app",
    description:
      "Create an app, or update one by passing its id (only the fields you pass change). Saved apps persist: Chrome runs them on every matching page load until they are disabled or deleted. CSS is injected at document_start; JavaScript runs at runAt inside an async function. Pages are often single-page apps, so make JavaScript idempotent and observe the DOM for content that appears later. When the active tab matches, it reloads so you can verify the saved app with a screenshot.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Id of an app to update." },
        name: { type: "string" },
        matches: {
          type: "array",
          items: { type: "string" },
          description:
            "Chrome match patterns, for example https://www.youtube.com/* or *://*.example.com/*.",
        },
        css: { type: "string" },
        js: { type: "string" },
        runAt: {
          type: "string",
          enum: ["document_start", "document_end", "document_idle"],
          description: "When the JavaScript runs. Defaults to document_idle.",
        },
        world: {
          type: "string",
          enum: ["USER_SCRIPT", "MAIN"],
          description: "Where the JavaScript runs. Defaults to USER_SCRIPT.",
        },
        enabled: { type: "boolean" },
        reload: {
          type: "boolean",
          description:
            "Reload the active tab when it matches. Defaults to true.",
        },
      },
    },
  },
  {
    name: "delete_app",
    description: "Delete a saved app.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
] as const;

export type BrowserTool = (typeof browserTools)[number]["name"];
