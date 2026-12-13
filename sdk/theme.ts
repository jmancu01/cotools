// Only local code maps the model's component names to selectors.
export const components = {
  page: "body",
  text: "body, body :is(div,span,p,li,a,button,input,textarea,article)",
  header:
    'header, [role="banner"], [data-testid="primaryColumn"] [role="tablist"]',
  navigation: 'nav, [role="navigation"]',
  sidebar: 'aside, [role="complementary"], [data-testid="sidebarColumn"]',
  main: 'main, [role="main"]',
  timeline:
    '[data-testid="primaryColumn"], [role="feed"], [aria-label^="Timeline"], main > section, main:has([role="tablist"]):has(article)',
  posts: 'article, [role="article"], [data-testid="tweet"]',
  headings: 'h1,h2,h3,h4,[role="heading"]',
  links: 'a[href], [role="link"]',
  buttons: 'button,[role="button"],input[type="submit"]',
  images: "article img, main figure img",
  inputs: 'input,textarea,[contenteditable="true"]',
  footer: 'footer,[role="contentinfo"]',
  logo: 'a[href="/home"][aria-label="X"],header h1 a[href="/home"],[role="banner"] h1 a[href="/home"],header a[aria-label="X"],header a[rel="home"]',
  grok: 'a[href^="/i/grok"],[data-testid="AppTabBar_Grok_Link"],[data-testid="GrokDrawer"],[data-testid="GrokDrawerHeader"],[data-testid="GrokActions"]',
  premium:
    'a[href^="/i/premium"],a[href^="/i/verified-choose"],[data-testid="premium-signup-tab"],:is(aside,[data-testid="sidebarColumn"]) section:has(a[href^="/i/premium"],a[href^="/i/verified-choose"])',
} as const;
export type Component = keyof typeof components;
export const fonts = {
  classic: 'Arial, "Helvetica Neue", sans-serif',
  system: "system-ui, sans-serif",
  serif: "Georgia, serif",
  mono: "ui-monospace, monospace",
};
const lengths = {
  "font-size": [10, 72],
  "border-radius": [0, 999],
  padding: [0, 80],
  gap: [0, 80],
  "max-width": [160, 2560],
  "border-width": [0, 12],
} as const;
const choices = {
  "font-family": Object.keys(fonts),
  "font-weight": ["400", "500", "600", "700", "800"],
  "text-align": ["left", "center", "right"],
  "border-style": ["solid", "dashed", "none"],
  "flex-direction": ["row", "column"],
  "margin-inline": ["auto"],
  display: ["none", "block", "flex", "grid"],
  icon: ["bird", "heart", "star"],
} as const;
const colors = ["color", "background-color", "border-color"] as const;
type Style = Partial<
  Record<keyof typeof lengths, number> & {
    [K in keyof typeof choices]: (typeof choices)[K][number];
  } & Record<(typeof colors)[number], string>
>;
export type Theme = {
  name: string;
  rules: { component: Component; style: Style }[];
};
export const maxThemeLength = 8192;

function validProperty(component: Component, key: string, value: unknown) {
  if (Object.hasOwn(lengths, key)) {
    const [min, max] = lengths[key as keyof typeof lengths];
    return (
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= min &&
      value <= max
    );
  }
  if (typeof value !== "string") return false;
  if (Object.hasOwn(choices, key)) {
    if (key === "icon" && component !== "logo") return false;
    if (key === "display" && ["page", "text"].includes(component)) return false;
    return (choices[key as keyof typeof choices] as readonly string[]).includes(
      value,
    );
  }
  return colors.some((c) => c === key) && /^#[a-f0-9]{6}$/i.test(value);
}

export function parseTheme(text: string): Theme {
  const invalid = new Error(
    "Invalid theme. Try a simpler combination of styles.",
  );
  if (text.length > maxThemeLength) throw invalid;
  let theme;
  try {
    theme = JSON.parse(
      text
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, ""),
    );
  } catch {
    throw invalid;
  }
  if (theme?.unsupported === true)
    throw new Error(
      "This theme needs unsupported styles. Try colors, fonts, layout or visibility.",
    );
  if (
    !theme ||
    typeof theme.name !== "string" ||
    !theme.name.trim() ||
    theme.name.length > 60 ||
    /[<>\u0000-\u001f]/.test(theme.name) ||
    Object.keys(theme).length !== 2 ||
    !Array.isArray(theme.rules) ||
    !theme.rules.length ||
    theme.rules.length > Object.keys(components).length
  )
    throw invalid;
  const seen = new Set<string>();
  for (const rule of theme.rules) {
    if (
      !rule ||
      typeof rule.component !== "string" ||
      !Object.hasOwn(components, rule.component) ||
      seen.has(rule.component) ||
      Object.keys(rule).length !== 2 ||
      !rule.style ||
      typeof rule.style !== "object" ||
      Array.isArray(rule.style) ||
      !Object.keys(rule.style).length
    )
      throw invalid;
    seen.add(rule.component);
    for (const [key, value] of Object.entries(rule.style))
      if (!validProperty(rule.component, key, value)) throw invalid;
  }
  return theme;
}

export function defineTheme(theme: Theme) {
  return parseTheme(JSON.stringify(theme));
}

export function themePrompt(request: string, current?: Theme) {
  return [
    "Design one Cotools site theme. Return a single JSON object without markdown.",
    'Example: {"name":"Morning","rules":[{"component":"header","style":{"background-color":"#afdfff"}},{"component":"buttons","style":{"border-radius":20}}]}',
    "Use a short name (max 60 characters) and at most one rule per component. Use only these components: " +
      Object.keys(components).join(", ") +
      ".",
    "Style keys with integer pixel values [min,max]: " +
      JSON.stringify(lengths),
    "Style keys with exact string choices: " + JSON.stringify(choices),
    "Color keys require six-digit hex strings starting with #: " +
      colors.join(", ") +
      ".",
    "Use icon only on logo. Use text for global typography. Never use display on page or text. Use display none to hide. For classic Twitter use Twitter Retro as name, header and navigation, timeline and posts, text, buttons, logo, grok and premium as appropriate.",
    'No selectors or code. If unsupported return {"unsupported":true}. Preserve all unchanged rules of the previous theme and return the full revision.',
    "Previous theme: " + JSON.stringify(current ?? null),
    "User request: " + JSON.stringify(request),
  ].join("\n");
}
