import { components, fonts, type Theme } from "../sdk/theme";

// Fixed CSS shapes avoid fetching icon assets or changing the page's DOM.
const shapes = {
  bird: "polygon(0 16%,14% 28%,30% 36%,44% 37%,43% 26%,48% 16%,56% 10%,67% 8%,77% 12%,82% 17%,96% 11%,89% 22%,100% 19%,89% 32%,87% 46%,80% 63%,68% 77%,51% 86%,32% 90%,15% 88%,0 81%,15% 80%,31% 72%,19% 68%,12% 58%,22% 59%,9% 50%,4% 38%,14% 41%,4% 30%)",
  heart:
    "polygon(50% 94%,0 42%,0 22%,16% 7%,34% 7%,50% 22%,66% 7%,84% 7%,100% 22%,100% 42%)",
  star: "polygon(50% 0,62% 36%,100% 36%,69% 59%,81% 96%,50% 74%,19% 96%,31% 59%,0 36%,38% 36%)",
};
export function matchingComponents(theme: Theme) {
  return theme.rules
    .filter((r) => document.querySelector(components[r.component]))
    .map((r) => r.component);
}

const timelineHeader = 'main header:has([role="tablist"])';

// Keep X's timeline tabs readable even when a global text rule sets a dark color.
function luminance(hex: string) {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
function readableText(background: string, requested?: string) {
  const bg = luminance(background) + 0.05;
  if (requested) {
    const fg = luminance(requested) + 0.05;
    if (Math.max(fg / bg, bg / fg) >= 4.5) return requested;
  }
  return bg / 0.05 > 1.05 / bg ? "#000000" : "#ffffff";
}

export function applyTheme(theme: Theme) {
  const sheet = new CSSStyleSheet();
  function rule(selector: string) {
    const i = sheet.insertRule(selector + "{}", sheet.cssRules.length);
    return (sheet.cssRules[i] as CSSStyleRule).style;
  }
  const x = location.hostname === "x.com";
  const text = theme.rules.find((r) => r.component === "text")?.style.color;
  for (const { component, style } of theme.rules) {
    let selector = ":is(" + components[component] + ")";
    if (x && component === "buttons")
      selector += ":not(:where(" + timelineHeader + " *))";
    const css = rule(selector);
    for (const [property, value] of Object.entries(style)) {
      if (property === "icon") continue;
      const formatted =
        typeof value === "number"
          ? value + "px"
          : property === "font-family"
            ? fonts[value as keyof typeof fonts]
            : value;
      css.setProperty(property, formatted, "important");
    }
    // X paints a separate sticky layer over the header on its home timeline.
    if (component === "header" && style["background-color"] && x) {
      const ink = readableText(style["background-color"], style.color ?? text);
      rule(
        timelineHeader + " :is(button, button *, [role=tab], [role=tab] *)",
      ).setProperty("color", ink, "important");
      rule(timelineHeader + "::before").setProperty(
        "background-color",
        style["background-color"],
        "important",
      );
    }
    if (style.icon) {
      rule(selector + " :is(svg,img)").setProperty(
        "display",
        "none",
        "important",
      );
      const icon = rule(selector + "::before");
      for (const [key, value] of Object.entries({
        content: '""',
        display: "inline-block",
        width: "30px",
        height: "30px",
        "background-color": style.color ?? "#1da1f2",
        "clip-path": shapes[style.icon],
      }))
        icon.setProperty(key, value, "important");
    }
  }
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  return () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (s) => s !== sheet,
    );
  };
}
