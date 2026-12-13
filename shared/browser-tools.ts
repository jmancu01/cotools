// Tools the agent uses to see and change the user's browser. The MCP server
// advertises them and the side panel executes them in the tab selected at send time.
export const browserTools = [
  {
    name: "screenshot",
    description:
      "Optional visual check of the target tab, available only while it is active. Prefer list_controls, inspect and observe. If capture is unavailable, continue without it.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "run_js",
    description:
      "Run JavaScript in the target tab's top frame and return the result as text. The code is the body of an async function: use `return` (or pass a single expression) to send back a value; DOM elements are returned as HTML. Use it to inspect the DOM, click, type, scroll or change the page. Changes made this way are temporary and disappear when the page reloads.",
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
      "Open a URL in the target tab, or go back, forward or reload. Waits until the page has loaded.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        action: { type: "string", enum: ["back", "forward", "reload"] },
      },
    },
  },
  {
    name: "list_controls",
    description:
      "List the visible interactive controls in the target tab (buttons, links, tabs, disclosures, inputs, menus) in document order, each with its label, state, what it opens or links to, and a selector you can pass to inspect, observe or run_js. Faster and more precise than reading the DOM to find what to click.",
    inputSchema: {
      type: "object",
      properties: {
        within: {
          type: "string",
          description: "CSS selector of a container to search in.",
        },
        query: {
          type: "string",
          description: "Only controls whose label contains this text.",
        },
        limit: { type: "number", description: "Defaults to 60." },
      },
    },
  },
  {
    name: "inspect",
    description:
      "Describe one element as structured data: a stable selector, size and position, visibility, attributes, ARIA and form state, key computed styles, its text, how many similar elements exist, and an outline of its subtree.",
    inputSchema: {
      type: "object",
      properties: {
        selector: { type: "string", description: "CSS selector." },
        limit: {
          type: "number",
          description: "Subtree elements to outline. Defaults to 60.",
        },
      },
      required: ["selector"],
    },
  },
  {
    name: "observe",
    description:
      "Perform one action in the target tab and report exactly what it changed, after the page settles: elements that became visible or hidden, attribute and ARIA state changes, elements added or removed, text changes, fetch and XHR request counts, and URL changes. Pass click or js for the action; pass neither to watch the page (for example while the user interacts). Watch the smallest container that holds both the control and what changes. Use it to learn how a site behaves and to verify your own changes. Each result has an id; pass it as compare_to on a later observation to check that another implementation behaves the same.",
    inputSchema: {
      type: "object",
      properties: {
        selector: {
          type: "string",
          description: "Container to watch. Defaults to the whole body.",
        },
        click: {
          type: "string",
          description:
            "CSS selector of an element to click with a full pointer, mouse and click sequence.",
        },
        js: {
          type: "string",
          description:
            "JavaScript to run as the action instead of a click, as in run_js (USER_SCRIPT world). Its return value is reported.",
        },
        until: {
          type: "string",
          description:
            "CSS selector that must match a visible element before the page counts as settled.",
        },
        wait: {
          type: "number",
          description:
            "Maximum milliseconds to wait for the page to settle (default 4000), or to watch without an action (default 5000).",
        },
        compare_to: {
          type: "string",
          description:
            "Id of an earlier observation, such as o1, to compare this one with.",
        },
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
      "Create an app, or update one by passing its id (only the fields you pass change). Saved apps persist: Chrome runs them on every matching page load until they are disabled or deleted. CSS is injected at document_start; JavaScript runs at runAt inside an async function. Pages are often single-page apps, so make JavaScript idempotent and observe the DOM for content that appears later. When the target tab matches, it reloads so you can verify the saved app with inspect or observe.",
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
        features: {
          type: "array",
          description:
            "Required on code changes. Complete list of active user-facing features, preserving stable IDs. Omit a feature only when explicitly removed.",
          items: {
            type: "object",
            properties: {
              id: {
                type: "string",
                description: "Stable slug, e.g. hide-shorts.",
              },
              name: { type: "string", description: "Short user-facing label." },
            },
            required: ["id", "name"],
          },
        },
        verify: {
          type: "string",
          description:
            "Read-only JavaScript returning true if the requested edit and retained features work on the reloaded page. Required when removing features. A failed check rejects the edit.",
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
            "Defaults to true. Code edits and verification always reload matching tabs.",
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
