import { defineTheme } from "./index";

// An editable starting point. This preview works without a provider.
export const twitterRetro = defineTheme({
  name: "Twitter Retro",
  rules: [
    { component: "page", style: { "background-color": "#c0deed" } },
    {
      component: "text",
      style: { "font-family": "classic", color: "#253746" },
    },
    { component: "header", style: { "background-color": "#aaddff" } },
    {
      component: "navigation",
      style: { "background-color": "#aaddff", gap: 6 },
    },
    {
      component: "timeline",
      style: {
        "background-color": "#ffffff",
        "max-width": 640,
        "margin-inline": "auto",
      },
    },
    {
      component: "posts",
      style: {
        "background-color": "#ffffff",
        "border-color": "#d5e5ed",
        "border-radius": 6,
      },
    },
    { component: "buttons", style: { "border-radius": 18 } },
    { component: "logo", style: { icon: "bird", color: "#0084b4" } },
    { component: "grok", style: { display: "none" } },
    { component: "premium", style: { display: "none" } },
  ],
});
