import type { Component, Theme } from "../../sdk/theme";

const names: Record<Component, string> = {
  page: "page",
  text: "text",
  header: "header",
  navigation: "navigation",
  sidebar: "sidebar",
  main: "main area",
  timeline: "timeline",
  posts: "posts",
  headings: "headings",
  links: "links",
  buttons: "buttons",
  images: "images",
  inputs: "form fields",
  footer: "footer",
  logo: "logo",
  grok: "Grok",
  premium: "Premium promotions",
};
const list = new Intl.ListFormat("en", { type: "conjunction" });
const labels = (keys: Component[]) => list.format(keys.map((k) => names[k]));

// Compare validated plans locally so revisions describe only the latest edit.
export function summarize(
  theme: Theme,
  matched: Component[],
  previous?: Theme,
) {
  const hidden: Component[] = [],
    missing: Component[] = [],
    restored: Component[] = [];
  const updated = new Set<Component>(),
    changes = new Set<string>();
  const lines: string[] = [];
  for (const { component, style } of theme.rules) {
    if (!matched.includes(component)) {
      missing.push(component);
      continue;
    }
    const before = previous?.rules.find(
      (r) => r.component === component,
    )?.style;
    if (style.display === "none") {
      if (before?.display !== "none") hidden.push(component);
      continue;
    }
    if (before?.display === "none") restored.push(component);
    const keys = new Set([
      ...Object.keys(before ?? {}),
      ...Object.keys(style),
    ] as Array<keyof typeof style>);
    for (const key of keys) {
      if (style[key] === before?.[key]) continue;
      if (key === "icon") {
        lines.push(
          style.icon
            ? "Replaced the logo with a " + style.icon + " icon."
            : "Restored the original logo.",
        );
      } else if (
        key === "border-radius" &&
        component === "buttons" &&
        style[key]
      ) {
        lines.push("Rounded the buttons.");
      } else {
        updated.add(component);
        changes.add(
          key.includes("color")
            ? "colors"
            : key.startsWith("font-") || key === "text-align"
              ? "typography"
              : "layout",
        );
      }
    }
  }
  for (const rule of previous?.rules ?? []) {
    if (!theme.rules.some((r) => r.component === rule.component))
      restored.push(rule.component);
  }
  if (updated.size) {
    const scope =
      updated.size > 3
        ? "across " + updated.size + " areas"
        : "for " + labels([...updated]);
    lines.unshift("Updated " + list.format([...changes]) + " " + scope + ".");
  }
  if (hidden.length) lines.push("Hid " + labels(hidden) + ".");
  if (restored.length) lines.push("Restored " + labels(restored) + ".");
  if (!lines.length) lines.push("No additional changes on this page.");
  return { lines, missing: labels(missing) };
}
