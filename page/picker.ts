import type { Picked } from "../shared/inspection";
import { clip, kind, labelOf, selectorOf, similarOf } from "./dom";

// The overlay lives in a closed shadow root so page styles cannot reach it,
// and ignores the pointer so the page keeps reporting what is under it.
const css = `
:host { all: initial; }
.box, .ghost, .tag, .hint { position: fixed; pointer-events: none; box-sizing: border-box; }
.box {
  display: none; border: 2px solid #3949e5; background: rgba(57, 73, 229, 0.1);
  border-radius: 5px; box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.7);
  transition: left 70ms, top 70ms, width 70ms, height 70ms;
}
.box.done { animation: done 420ms ease-out forwards; }
@keyframes done {
  0% { box-shadow: 0 0 0 0 rgba(57, 73, 229, 0.5); background: rgba(57, 73, 229, 0.22); }
  100% { box-shadow: 0 0 0 16px rgba(57, 73, 229, 0); opacity: 0; }
}
.ghost { border: 1.5px dashed rgba(57, 73, 229, 0.75); border-radius: 4px; background: rgba(57, 73, 229, 0.04); }
.tag {
  display: none; align-items: center; gap: 7px; max-width: min(440px, calc(100vw - 16px));
  padding: 5px 9px; border-radius: 8px; background: #1b2145; color: #fff;
  font: 500 12px/1.35 system-ui, -apple-system, sans-serif; white-space: nowrap;
  box-shadow: 0 6px 18px rgba(17, 22, 60, 0.28);
}
.tag b { color: #c9cdff; font-weight: 700; }
.tag .label { overflow: hidden; text-overflow: ellipsis; }
.tag .size { color: #9aa1c6; font-variant-numeric: tabular-nums; }
.tag .similar { padding: 1px 6px; border-radius: 6px; background: #3949e5; font-weight: 650; }
.hint {
  left: 50%; bottom: 18px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px;
  padding: 9px 14px; border-radius: 12px; background: rgba(27, 33, 69, 0.95); color: #fff;
  font: 500 12.5px/1.3 system-ui, -apple-system, sans-serif; white-space: nowrap;
  box-shadow: 0 10px 28px rgba(17, 22, 60, 0.3); animation: rise 180ms ease-out;
}
.hint.top { bottom: auto; top: 18px; }
.hint strong { font-weight: 700; }
.hint span { color: #b9bedc; }
.hint kbd {
  font: 650 11px ui-monospace, SFMono-Regular, monospace; color: #fff;
  padding: 2px 6px; margin: 0 2px; border-radius: 5px; background: rgba(255, 255, 255, 0.16);
}
@keyframes rise { from { opacity: 0; transform: translate(-50%, 8px); } }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
`;

function overlay() {
  const host = document.createElement("cotools-overlay");
  host.style.cssText =
    "all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;display:block!important";
  const root = host.attachShadow({ mode: "closed" });
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement("style");
    style.textContent = css;
    root.append(style);
  }
  document.documentElement.append(host);
  const element = (name: string) => {
    const child = document.createElement("div");
    child.className = name;
    root.append(child);
    return child;
  };
  return { host, element };
}

function place(element: HTMLElement, rect: DOMRect) {
  Object.assign(element.style, {
    display: "block",
    left: rect.left + "px",
    top: rect.top + "px",
    width: rect.width + "px",
    height: rect.height + "px",
  });
}

// A crosshair over the whole page while picking.
function crosshair() {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      "*, *::before, *::after { cursor: crosshair !important; }",
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (s) => s !== sheet,
      );
    };
  } catch {
    return () => {};
  }
}

function text(parent: HTMLElement, tag: string, value: string, name = "") {
  const child = document.createElement(tag);
  child.textContent = value;
  if (name) child.className = name;
  parent.append(child);
}

type Session = {
  cancel: () => void;
  step: (direction: "up" | "down") => void;
  confirm: () => void;
};
let session: Session | undefined;

export function pick(): Promise<Picked | null> {
  session?.cancel();
  return new Promise((resolve) => {
    const abort = new AbortController();
    const options = { capture: true, signal: abort.signal };
    const { host, element } = overlay();
    const ghosts = element("ghosts");
    const box = element("box");
    const tag = element("tag");
    const hint = element("hint");
    text(hint, "strong", "Select an element");
    text(hint, "span", "Click to choose");
    const keys = document.createElement("span");
    for (const [key, label] of [
      ["↑", ""],
      ["↓", " adjust "],
      ["Esc", " cancel"],
    ] as const) {
      text(keys, "kbd", key);
      if (label) keys.append(label);
    }
    hint.append(keys);
    const restore = crosshair();

    let hovered: Element | undefined;
    let current: Element | undefined;
    const trail: Element[] = [];
    const groups = new WeakMap<Element, ReturnType<typeof similarOf>>();
    const similar = (el: Element) => {
      if (!groups.has(el)) groups.set(el, similarOf(el));
      return groups.get(el);
    };
    let frame = 0;

    function draw() {
      frame = 0;
      ghosts.replaceChildren();
      if (!current?.isConnected) {
        box.style.display = tag.style.display = "none";
        return;
      }
      const rect = current.getBoundingClientRect();
      place(box, rect);
      host.dataset.selected = kind(current);
      const group = similar(current);
      if (group)
        for (const other of [
          ...document.querySelectorAll(group.selector),
        ].slice(0, 60)) {
          if (other === current) continue;
          const r = other.getBoundingClientRect();
          if (r.bottom < 0 || r.top > innerHeight || !r.width || !r.height)
            continue;
          const ghost = document.createElement("div");
          ghost.className = "ghost";
          place(ghost, r);
          ghosts.append(ghost);
        }
      tag.replaceChildren();
      text(tag, "b", kind(current));
      const label = labelOf(current);
      if (label) text(tag, "span", "“" + clip(label, 40) + "”", "label");
      text(
        tag,
        "span",
        `${Math.round(rect.width)}×${Math.round(rect.height)}`,
        "size",
      );
      if (group) text(tag, "span", `+${group.count - 1} similar`, "similar");
      tag.style.display = "flex";
      const height = 28;
      const top =
        rect.top > height + 6
          ? rect.top - height - 4
          : rect.bottom + height + 6 < innerHeight
            ? rect.bottom + 4
            : rect.top + 4;
      tag.style.top = top + "px";
      tag.style.left =
        Math.max(8, Math.min(rect.left, innerWidth - tag.offsetWidth - 8)) +
        "px";
    }
    const redraw = () => {
      frame ||= requestAnimationFrame(draw);
    };
    const target = (event: Event) => {
      const node = event.target;
      if (!(node instanceof Element) || node.localName === "cotools-overlay")
        return;
      return node === document.documentElement ? document.body : node;
    };

    function finish(selected?: Element) {
      if (abort.signal.aborted) return;
      abort.abort();
      cancelAnimationFrame(frame);
      restore();
      session = undefined;
      if (!selected?.isConnected) {
        host.remove();
        return resolve(null);
      }
      const rect = selected.getBoundingClientRect();
      const group = similar(selected);
      ghosts.remove();
      tag.remove();
      hint.remove();
      place(box, rect);
      box.classList.add("done");
      setTimeout(() => host.remove(), 450);
      resolve({
        selector: selectorOf(selected),
        kind: kind(selected),
        label: labelOf(selected),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        ...(group ? { similar: group } : {}),
        url: location.href,
      });
    }
    session = {
      cancel: () => finish(),
      step(direction) {
        if (!current) return;
        if (direction === "up") {
          const parent = current.parentElement;
          if (!parent || parent === document.documentElement) return;
          trail.push(current);
          current = parent;
        } else if (trail.length) current = trail.pop();
        redraw();
      },
      confirm: () => finish(current),
    };

    window.addEventListener(
      "pointermove",
      (event) => {
        const node = target(event);
        hint.classList.toggle("top", event.clientY > innerHeight - 90);
        if (!node || node === hovered) return;
        hovered = current = node;
        trail.length = 0;
        redraw();
      },
      options,
    );
    window.addEventListener("scroll", redraw, { ...options, passive: true });
    window.addEventListener("resize", redraw, options);
    window.addEventListener(
      "keydown",
      (event) => {
        const actions: Record<string, () => void> = {
          Escape: () => finish(),
          ArrowUp: () => session?.step("up"),
          ArrowDown: () => session?.step("down"),
          Enter: () => finish(current),
        };
        const run = actions[event.key];
        if (!run) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        run();
      },
      options,
    );
    // Keep the page from reacting to the selecting click.
    for (const type of [
      "pointerdown",
      "mousedown",
      "pointerup",
      "mouseup",
      "click",
      "dblclick",
      "auxclick",
      "contextmenu",
    ])
      window.addEventListener(
        type,
        (event) => {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (type !== "click" || !event.isTrusted) return;
          const node = target(event);
          if (node && (!current || !current.contains(node))) current = node;
          finish(current);
        },
        options,
      );
  });
}

export const pickStep = (direction: "up" | "down") =>
  session?.step(direction === "up" ? "up" : "down");
export const pickConfirm = () => session?.confirm();
export const cancelPick = () => session?.cancel();

// Briefly outline an element the user selected earlier, from a chip in the panel.
let flash: { host: HTMLElement; timer: number } | undefined;
export function highlight(input: { selector?: string; all?: boolean } | null) {
  if (flash) {
    clearTimeout(flash.timer);
    flash.host.remove();
    flash = undefined;
  }
  if (!input?.selector) return false;
  let matches: Element[];
  try {
    matches = [...document.querySelectorAll(input.selector)].slice(
      0,
      input.all ? 60 : 1,
    );
  } catch {
    return false;
  }
  if (!matches.length) return false;
  const { host, element } = overlay();
  for (const match of matches) {
    const rect = match.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    place(element(matches.length > 1 ? "ghost" : "box"), rect);
  }
  flash = { host, timer: window.setTimeout(() => highlight(null), 2500) };
  return true;
}
