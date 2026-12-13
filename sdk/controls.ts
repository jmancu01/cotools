// Shared page controls keep styles isolated from the host site.
const controlTag = "cotools-control";
export function control(text: string, click?: () => void) {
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
