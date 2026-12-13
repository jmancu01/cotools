# Inspect and replicate a site's behavior

Cotools gives the agent tools to learn how a page behaves from evidence, not guesses, and to check that a rebuilt version behaves the same. The method adapts the single-action investigation in [REA's browser guide](https://rea.tools/guides/browser/) and the evidence checks in its [environment guide](https://rea.tools/guides/rl-environments/). Everything runs in your browser through the side panel. No debugging port or extra installation is needed.

## Which tab the agent uses

Each message targets the tab active in the panel’s window when you send it. You can switch tabs while the agent works. Navigation and reloads keep the same target. If you close it, page tools stop working until you send a new message. Saved apps still apply to all URLs that match their rules.

The agent checks structure, styles and behavior first. Screenshots are optional and require the target tab to be active. If you switch away during a capture, the panel discards the image. Background tabs can update more slowly, so an observation that times out may need another check.

## Ask

Describe what you want to understand, for example “How does the Details panel on this product card work? Explain how to rebuild it and give an acceptance test.” To be precise, click **Select** and point at the control or the area first. The agent then works on its own:

1. **Find.** `list_controls` lists the visible buttons, links, tabs, disclosures and inputs with their labels, state, what each one opens and a selector. `inspect` describes one element: selector, size, visibility, attributes, ARIA and form state, key styles, text, similar elements and an outline of its subtree.
2. **Act and observe.** `observe` clicks a control or runs JavaScript, waits until the page settles and reports what changed in the watched container:

   | Evidence                                                  | Source                                                     |
   | --------------------------------------------------------- | ---------------------------------------------------------- |
   | Elements that became visible or hidden                    | Samples before and after, top-most element only            |
   | Attribute and ARIA state changes, with old and new values | Mutation log over the whole container                      |
   | Elements added and removed, grouped by parent             | Mutation log; moved elements are not counted               |
   | Text changes                                              | Mutation log                                               |
   | Fetch and XHR request counts                              | Page-wide resource timing; names and bodies are never read |
   | URL changes within the page                               | `location` before and after                                |

   Without an action, `observe` watches the page, for example while you click something yourself. A page counts as settled after 400 ms without mutations and no `aria-busy` element, or as soon as the `until` selector matches a visible element. It waits up to 4 seconds unless the agent passes `wait`.

3. **Explain.** The agent reports what it observed, its hypotheses and what is still unknown, and ends with an acceptance test.

A useful answer for the Details example looks like this.

- **Observed.** Clicking Details set `aria-expanded` from false to true, made the section visible and added two list items after one fetch.
- **Hypothesis.** The items load on demand. The fetch count alone cannot prove that link because it covers the whole page.
- **Unknown.** Whether the panel stays open across navigation and how errors appear. Repeat from another starting state before relying on either.
- **Acceptance test.** Given a collapsed card, activating Details sets `aria-expanded` to true and reveals the section with its items.

## Replicate and verify

Ask the agent to rebuild the behavior, for example as an app on the same site or in a page of your own. Each observation has an id such as `o1`. The agent repeats the same action on its version with `compare_to: "o1"`. The comparison uses a fingerprint of changes by kind of element, such as `button aria-expanded false → true`, `section visible false → true` or `added li`, so different markup can still match. The agent fixes every missing or extra change it reports. In the [browser test](../tests/browser.mjs), a card that loads its items with fetch and a replica that renders them locally match. A second click that only appends items does not.

A match covers state, visibility and added or removed elements. Check content, keyboard behavior, layout and timing separately. Styles and request counts can differ legitimately and are not compared. Observations stay in memory while the side panel is open.

## Limits

- `observe` samples visibility and styles for the first 600 elements of the watched container. Watch the smallest container that holds both the control and what changes.
- A click that loads a new document ends the observation. The agent continues on the new page with `list_controls` or `inspect`.
- The tools work in the top document. Selectors do not cross into frames or shadow roots.
- Clicks from `observe` are synthetic. Most sites accept them, but some ignore events that are not trusted. Sites may run any handler on a click, so use test data.
