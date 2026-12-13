import type { Selection } from "../shared/tools";

function part(element: Element) {
  const tag = CSS.escape(element.localName);
  if (element.id && element.id.length < 80 && !/\d{5}/.test(element.id)) {
    const id = "#" + CSS.escape(element.id);
    if (document.querySelectorAll(id).length === 1) return id;
  }
  const parent = element.parentElement;
  const siblings = parent
    ? [...parent.children].filter((e) => e.localName === element.localName)
    : [];
  return siblings.length > 1
    ? tag + ":nth-of-type(" + (siblings.indexOf(element) + 1) + ")"
    : tag;
}
function path(element: Element) {
  const parts: string[] = [];
  let current: Element | null = element;
  while (current && current !== document.body) {
    const segment = part(current);
    parts.unshift(segment);
    if (segment.startsWith("#")) break;
    current = current.parentElement;
  }
  if (current === document.body) parts.unshift("body");
  return parts.join(" > ");
}
function describe(el: Element): Selection {
  const tag = /^[a-z]{1,20}$/.test(el.localName) ? el.localName : "element";
  const single = { selector: path(el), tag, count: 1 };
  // Find the nearest repeating group, including a repeated parent card.
  const suffix: string[] = [];
  for (
    let e: Element | null = el;
    e && e !== document.body && e.parentElement;
    e = e.parentElement
  ) {
    const parent: Element = e.parentElement;
    const same = [...parent.children].filter(
      (child) => child.localName === e!.localName,
    );
    if (same.length > 1) {
      const cls = [...e.classList].find(
        (c) => same.filter((s) => s.classList.contains(c)).length > 1,
      );
      const group =
        CSS.escape(e.localName) + (cls ? "." + CSS.escape(cls) : "");
      const selector = [path(parent), group, ...suffix].join(" > ");
      const matches = document.querySelectorAll(selector);
      if (
        matches.length > 1 &&
        matches.length <= 500 &&
        selector.length <= 1024
      )
        return { single, similar: { selector, tag, count: matches.length } };
    }
    suffix.unshift(part(e));
  }
  return { single };
}

export function pick(onSelect: (selection?: Selection) => void) {
  const abort = new AbortController();
  const options = { capture: true, signal: abort.signal };
  const overlay = document.createElement("div");
  overlay.setAttribute("data-cotools-picker", "");
  overlay.style.cssText =
    "position:fixed!important;z-index:2147483647!important;pointer-events:none!important;border:2px solid #3949e5!important;background:#3949e51a!important;box-sizing:border-box!important;border-radius:4px!important;display:none";
  const tip = document.createElement("span");
  tip.style.cssText =
    "position:absolute;left:0;background:#3949e5;color:white;font:600 12px system-ui;padding:5px 8px;border-radius:4px;white-space:nowrap";
  overlay.append(tip);
  document.documentElement.append(overlay);
  let hovered: Element | undefined;
  let current: Element | undefined;
  function draw(el?: Element) {
    if (
      !el ||
      el.closest("cotools-control") ||
      el === document.body ||
      el === document.documentElement ||
      !el.isConnected
    ) {
      current = undefined;
      overlay.style.display = "none";
      return;
    }
    current = el;
    const box = el.getBoundingClientRect();
    Object.assign(overlay.style, {
      display: "block",
      left: box.left + "px",
      top: box.top + "px",
      width: box.width + "px",
      height: box.height + "px",
    });
    tip.style.top = box.top > 32 ? "-28px" : "0";
    tip.textContent = el.localName + " · Click to select · Esc to exit";
  }
  function clean() {
    abort.abort();
    overlay.remove();
  }
  window.addEventListener(
    "pointermove",
    (e) => {
      if (e.target instanceof Element && e.target !== hovered) {
        hovered = e.target;
        draw(hovered);
      }
    },
    options,
  );
  window.addEventListener("scroll", () => draw(current), options);
  window.addEventListener(
    "keydown",
    (e) => {
      if (!["Escape", "ArrowUp", "ArrowDown", "Enter"].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") {
        clean();
        onSelect();
      }
      if (
        e.key === "ArrowUp" &&
        current?.parentElement &&
        current.parentElement !== document.body
      )
        draw(current.parentElement);
      if (e.key === "ArrowDown") draw(hovered);
      if (e.key === "Enter" && current && current.isConnected) {
        clean();
        onSelect(describe(current));
      }
    },
    options,
  );
  for (const name of [
    "pointerdown",
    "mousedown",
    "mouseup",
    "pointerup",
    "click",
  ]) {
    window.addEventListener(
      name,
      (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (name !== "click" || !e.isTrusted) return;
        if (
          e.target instanceof Element &&
          (!current || !current.contains(e.target))
        )
          draw(e.target);
        if (current) {
          clean();
          onSelect(describe(current));
        }
      },
      options,
    );
  }
  return clean;
}
