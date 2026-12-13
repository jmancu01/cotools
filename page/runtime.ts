import type { Tool } from "../shared/tools";

const controlTag = "cotools-control";
function control(text: string, click?: () => void) {
  const host = document.createElement(controlTag);
  const root = host.attachShadow({ mode: "closed" });
  const item = document.createElement(click ? "button" : "span");
  item.textContent = text;
  item.style.cssText =
    "display:inline-block;cursor:" +
    (click ? "pointer" : "default") +
    ";margin:4px;padding:5px 10px;border-radius:8px;border:0;color:#fff;background:#3949e5;font:600 13px/1.4 system-ui;white-space:nowrap";
  if (click) {
    item.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.isTrusted) click();
    });
  }
  root.append(item);
  return { host, item };
}

// Store opaque item keys instead of page text or URLs.
function identity(element: Element) {
  const link = element.matches("a")
    ? element
    : element.querySelector("a[href]");
  const key =
    element.getAttribute("data-id") ||
    element.id ||
    link?.getAttribute("href") ||
    element.textContent?.trim().slice(0, 250) ||
    "";
  let hash = 2166136261;
  for (const c of key) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(36);
}

export function apply(tool: Tool, hidden: string[], preview: boolean) {
  const { selector } = tool.target;
  const actions = tool.plan.actions;
  const badge = actions.find((a) => a.kind === "badge");
  const dismiss = actions.find((a) => a.kind === "dismiss");
  const sheet = new CSSStyleSheet();
  const rule = sheet.insertRule(selector + "{}");
  const style = (sheet.cssRules[rule] as CSSStyleRule).style;
  for (const a of actions) {
    switch (a.kind) {
      case "hide":
        style.setProperty("display", "none", "important");
        break;
      case "color":
        style.setProperty("color", a.value, "important");
        break;
      case "background":
        style.setProperty("background-color", a.value, "important");
        break;
      case "bold":
        style.setProperty("font-weight", "700", "important");
        break;
      case "size":
        style.setProperty("font-size", a.value + "px", "important");
        break;
    }
  }
  const marker = "data-cotools-" + tool.id;
  sheet.insertRule("[" + marker + "]{display:none!important}", 1);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  const mounted = new Map<
    Element,
    { controls: ReturnType<typeof control>[]; key: string }
  >();
  const dismissed = new Set(hidden);
  let show = false;
  let timer: number | undefined;
  function toggle() {
    show = !show;
    refresh();
  }
  const toggleButton = control("", toggle);
  toggleButton.host.style.cssText =
    "position:fixed;right:12px;bottom:12px;z-index:2147483646";
  function setHidden(key: string) {
    if (dismissed.has(key)) dismissed.delete(key);
    else dismissed.add(key);
    if (!preview)
      void browser.storage.local.set({ ["hidden:" + tool.id]: [...dismissed] });
    refresh();
  }
  function remove(el: Element) {
    el.removeAttribute(marker);
    mounted.get(el)?.controls.forEach((c) => c.host.remove());
    mounted.delete(el);
  }
  function refresh() {
    const matches = new Set(
      Array.from(document.querySelectorAll(selector)).slice(0, 500),
    );
    for (const [el, m] of mounted)
      if (
        !matches.has(el) ||
        m.key !== identity(el) ||
        m.controls.some((c) => !c.host.isConnected)
      )
        remove(el);
    for (const el of matches) {
      const key = identity(el);
      if (!mounted.has(el)) {
        const controls: ReturnType<typeof control>[] = [];
        if (badge?.kind === "badge") controls.push(control(badge.value));
        if (dismiss?.kind === "dismiss")
          controls.push(control(dismiss.value, () => setHidden(key)));
        // Keep cards in their original grid cells. Void and interactive elements
        // cannot contain a second interactive control.
        const nodes = controls.map((c) => c.host);
        if (
          el.matches(
            "article,section,div,li,aside,figure,main,header,footer",
          ) &&
          !el.closest("a,button,[contenteditable]")
        )
          el.prepend(...nodes);
        else el.before(...nodes);
        mounted.set(el, { key, controls });
      }
      const hidden = dismissed.has(key);
      const controls = mounted.get(el)!.controls;
      if (dismiss?.kind === "dismiss") {
        el.toggleAttribute(marker, hidden && !show);
        const button = controls.at(-1)!.item;
        const label = hidden ? "Restore" : dismiss.value;
        if (button.textContent !== label) button.textContent = label;
        for (const c of controls)
          c.host.style.display = hidden && !show ? "none" : "";
      }
    }
    if (dismissed.size && dismiss && matches.size) {
      const text = show
        ? "Hide dismissed"
        : "Show dismissed (" + dismissed.size + ")";
      if (toggleButton.item.textContent !== text)
        toggleButton.item.textContent = text;
      if (!toggleButton.host.isConnected)
        document.body.append(toggleButton.host);
    } else toggleButton.host.remove();
  }
  const observer = new MutationObserver(() => {
    if (timer === undefined)
      timer = window.setTimeout(() => {
        timer = undefined;
        refresh();
      }, 100);
  });
  if (badge || dismiss) {
    refresh();
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["id", "class", "data-id", "href"],
    });
  }
  return () => {
    observer.disconnect();
    clearTimeout(timer);
    for (const el of mounted.keys()) remove(el);
    toggleButton.host.remove();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (s) => s !== sheet,
    );
  };
}
