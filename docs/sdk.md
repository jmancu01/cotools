# Cotools app SDK

Use the internal TypeScript SDK to define a bundled starting point or test a generated plan. Both constructors return plain JSON-compatible data and throw on invalid input. The builder supplies the selected target, origin and ID separately, previews the plan, and asks the user before saving.

```ts
import { badge, defineTheme, defineTool, dismissButton } from "../sdk/index";

const inbox = defineTool({
  name: "Reading list",
  actions: [badge("Read later"), dismissButton("Archive")],
});

const theme = defineTheme({
  name: "Reading mode",
  rules: [
    { component: "text", style: { "font-family": "serif", "font-size": 18 } },
    { component: "main", style: { "max-width": 720, "margin-inline": "auto" } },
    { component: "sidebar", style: { display: "none" } },
  ],
});
```

Selection tools support hiding, bold text, foreground and background colors, text size, badges and dismissal controls. A hide action runs alone. The shared controls in [controls.ts](../sdk/controls.ts) use closed shadow roots and plain text. The page runtime owns dismissal state, mounting and cleanup.

Themes support one rule per named component. Specify integer pixel values for lengths, six-digit hex colors, and the enumerated values in [theme.ts](../sdk/theme.ts). The same definitions drive the prompt and validator. The renderer writes only validated properties to a document stylesheet. Local CSS shapes supply the bird, heart and star icons for logo links. Removing the stylesheet restores the page.

See [Twitter Retro](../sdk/twitter-retro.ts) for a complete example. To add a component, map it to a stable selector in the SDK, add matching fixture markup, and test both application and removal. Keep selectors, executable code and host permissions outside generated plans.
