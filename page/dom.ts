// DOM helpers shared by the inspector tools and the picker.

const roles = new Set([
  "alert",
  "button",
  "checkbox",
  "combobox",
  "dialog",
  "grid",
  "link",
  "list",
  "listbox",
  "listitem",
  "menu",
  "menuitem",
  "option",
  "radio",
  "region",
  "slider",
  "status",
  "switch",
  "tab",
  "tablist",
  "tabpanel",
  "textbox",
  "tree",
  "treeitem",
]);

export function kind(element: Element) {
  const role = element.getAttribute("role");
  if (role && roles.has(role)) return role;
  return /^[a-z][a-z0-9-]{0,30}$/.test(element.localName)
    ? element.localName
    : "element";
}

export function readState(element: Element) {
  const state: Record<string, string | boolean> = {};
  for (const key of [
    "expanded",
    "selected",
    "pressed",
    "checked",
    "current",
    "disabled",
    "busy",
    "hidden",
  ]) {
    const value = element.getAttribute("aria-" + key);
    if (value !== null && value.length <= 20) state["aria-" + key] = value;
  }
  if (
    element instanceof HTMLDetailsElement ||
    element instanceof HTMLDialogElement
  )
    state.open = element.open;
  if (element.matches("button, input, select, textarea, fieldset, option"))
    if (element.matches(":disabled")) state.disabled = true;
  if (
    element instanceof HTMLInputElement &&
    ["checkbox", "radio"].includes(element.type)
  )
    state.checked = element.checked;
  return state;
}

export function visible(element: Element) {
  return element.checkVisibility({
    checkVisibilityCSS: true,
    checkOpacity: true,
  });
}

export const clip = (text: string, max: number) =>
  text.length > max ? text.slice(0, max - 1) + "…" : text;
const squash = (text: string) => text.replace(/\s+/g, " ").trim();

// A short human label: the accessible name when there is one, otherwise the
// first visible words. Bounded so huge containers stay cheap.
export function labelOf(element: Element) {
  const aria = element.getAttribute("aria-label");
  if (aria?.trim()) return clip(squash(aria), 60);
  const by = element.getAttribute("aria-labelledby");
  if (by) {
    const text = squash(
      by
        .split(/\s+/)
        .slice(0, 4)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" "),
    );
    if (text) return clip(text, 60);
  }
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    const label = squash(element.labels?.[0]?.textContent ?? "");
    if (label) return clip(label, 60);
    const hint = element.getAttribute("placeholder") || element.name;
    if (hint) return clip(squash(hint), 60);
  }
  if (element instanceof HTMLImageElement && element.alt)
    return clip(squash(element.alt), 60);
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest("script, style, noscript, template")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  let text = "";
  for (let count = 0; walker.nextNode() && count < 60; count++) {
    text += " " + (walker.currentNode as Text).data;
    if (text.length > 120) break;
  }
  text = squash(text);
  if (text) return clip(text, 60);
  const title = element.getAttribute("title");
  return title ? clip(squash(title), 60) : "";
}

// For example: button "Subscribe", section#details or div.card.
export function nameOf(element: Element) {
  const type = kind(element);
  const label = labelOf(element);
  if (label) return `${type} "${label}"`;
  if (element.id && element.id.length <= 40) return `${type}#${element.id}`;
  const name = [...element.classList].find(
    (c) => c.length <= 30 && !/\d{3}/.test(c),
  );
  return name ? `${type}.${name}` : type;
}

function count(selector: string) {
  try {
    return document.querySelectorAll(selector).length;
  } catch {
    return 0;
  }
}

const stable = ["data-testid", "data-test", "data-qa", "data-cy", "name"];
const quoted = (value: string) => '"' + value.replace(/["\\]/g, "\\$&") + '"';

function position(element: Element) {
  const tag = CSS.escape(element.localName);
  const parent = element.parentElement;
  if (!parent) return tag;
  const same = [...parent.children].filter(
    (child) => child.localName === element.localName,
  );
  return same.length > 1
    ? `${tag}:nth-of-type(${same.indexOf(element) + 1})`
    : tag;
}

// A unique ID or stable test attribute anchors the path. Generated-looking
// IDs are skipped because they change between visits.
function anchor(element: Element) {
  const tag = CSS.escape(element.localName);
  if (
    element.id &&
    element.id.length <= 64 &&
    !/\d{4,}|^[:_-]|[:.]/.test(element.id)
  ) {
    const selector = "#" + CSS.escape(element.id);
    if (count(selector) === 1) return selector;
  }
  for (const attribute of [...stable, "aria-label"]) {
    const value = element.getAttribute(attribute);
    if (!value || value.length > 60) continue;
    const selector = `${tag}[${attribute}=${quoted(value)}]`;
    if (count(selector) === 1) return selector;
  }
}

export function selectorOf(element: Element): string {
  if (element === document.body) return "body";
  if (element === document.documentElement) return "html";
  const parts: string[] = [];
  for (
    let current: Element | null = element;
    current && current !== document.documentElement;
    current = current.parentElement
  ) {
    if (current === document.body) {
      parts.unshift("body");
      break;
    }
    const fixed = anchor(current);
    parts.unshift(fixed ?? position(current));
    if (fixed) break;
  }
  const selector = parts.join(" > ");
  try {
    if (document.querySelector(selector) === element) return selector;
  } catch {
    /* Fall back to positions below. */
  }
  const path: string[] = [];
  for (
    let current: Element | null = element;
    current && current !== document.body;
    current = current.parentElement
  )
    path.unshift(position(current));
  return ["body", ...path].join(" > ");
}

// The nearest repeating group the element belongs to, such as every card in a
// grid or the same button inside each card.
export function similarOf(element: Element) {
  const suffix: string[] = [];
  for (
    let current: Element | null = element;
    current && current !== document.body && current.parentElement;
    current = current.parentElement
  ) {
    const parent: Element = current.parentElement;
    const same = [...parent.children].filter(
      (child) => child.localName === current!.localName,
    );
    if (same.length > 1) {
      const shared = [...current.classList].find(
        (c) => same.filter((s) => s.classList.contains(c)).length > 1,
      );
      const group =
        CSS.escape(current.localName) +
        (shared ? "." + CSS.escape(shared) : "");
      const selector = [selectorOf(parent), group, ...suffix].join(" > ");
      const total = count(selector);
      if (total > 1 && total <= 500 && selector.length <= 1024)
        return { selector, count: total };
    }
    suffix.unshift(position(current));
  }
}

export function styleOf(element: Element, rich = false) {
  const css = getComputedStyle(element);
  const style: Record<string, string> = {
    display: css.display,
    position: css.position,
    color: css.color,
    background: css.backgroundColor,
    font: `${css.fontSize} ${css.fontWeight}`,
    padding: css.padding,
    gap: css.gap,
    radius: css.borderRadius,
    opacity: css.opacity,
  };
  if (rich)
    Object.assign(style, {
      family: css.fontFamily.split(",")[0]!.trim(),
      lineHeight: css.lineHeight,
      margin: css.margin,
      border: css.border,
      zIndex: css.zIndex,
      overflow: css.overflow,
      transition: css.transition,
    });
  // Long expressions such as gradients would dominate the output.
  for (const key of Object.keys(style))
    if (style[key]!.length > 96) style[key] = clip(style[key]!, 96);
  return style;
}

export const skipped = new Set(["script", "style", "noscript", "template"]);
// Walk elements without script internals or SVG drawing primitives.
export function walk(root: Element) {
  return document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => {
      const element = node as Element;
      if (skipped.has(element.localName)) return NodeFilter.FILTER_REJECT;
      if (element.parentElement?.closest("svg"))
        return NodeFilter.FILTER_REJECT;
      if (element.localName === "cotools-overlay")
        return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
}

export function find(selector: string) {
  try {
    return document.querySelector(selector);
  } catch (error) {
    throw new Error(
      `Invalid selector ${selector}: ${(error as Error).message}`,
    );
  }
}
