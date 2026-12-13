import {
  diffSnapshots,
  type ControlList,
  type Grouped,
  type InspectResult,
  type Observation,
  type Sample,
  type Snapshot,
} from "../shared/inspection";
import {
  clip,
  find,
  kind,
  labelOf,
  nameOf,
  readState,
  selectorOf,
  similarOf,
  styleOf,
  visible,
  walk,
} from "./dom";

export type Failure = { failure: string };
const fail = (error: unknown): Failure => ({
  failure: error instanceof Error ? error.message : String(error),
});
const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback;
const located = (element: Element) =>
  `${nameOf(element)} (${selectorOf(element)})`;

function sample(
  root: Element,
  identify: (element: Element) => number,
  limit: number,
): Snapshot {
  const nodes: Sample[] = [];
  if (!root.isConnected) return { nodes, truncated: false };
  const walker = walk(root);
  const depth = new Map<Element, number>();
  do {
    if (nodes.length === limit) return { nodes, truncated: true };
    const element = walker.currentNode as Element;
    const parent = element === root ? null : element.parentElement;
    const level = parent ? (depth.get(parent) ?? 0) + 1 : 0;
    depth.set(element, level);
    const box = element.getBoundingClientRect();
    nodes.push({
      id: identify(element),
      kind: kind(element),
      name: nameOf(element),
      parent: parent && identify(parent),
      depth: level,
      visible: visible(element),
      width: Math.round(box.width),
      height: Math.round(box.height),
      state: readState(element),
      style: styleOf(element),
    });
  } while (walker.nextNode());
  return { nodes, truncated: false };
}

export function inspect(input: {
  selector?: string;
  limit?: number;
}): InspectResult | Failure {
  try {
    if (!input.selector) return fail("Pass selector.");
    const element = find(input.selector);
    if (!element) return fail(`No element matches ${input.selector}.`);
    const limit = clamp(input.limit, 1, 300, 60);
    const box = element.getBoundingClientRect();
    const attributes: Record<string, string> = {};
    for (const attribute of [...element.attributes].slice(0, 24))
      attributes[attribute.name] = clip(attribute.value, 120);
    const tree: InspectResult["tree"] = [];
    const walker = walk(element);
    const depth = new Map<Element, number>();
    let truncated = false;
    do {
      if (tree.length === limit) {
        truncated = true;
        break;
      }
      const node = walker.currentNode as Element;
      const level =
        node === element ? 0 : (depth.get(node.parentElement!) ?? 0) + 1;
      depth.set(node, level);
      const rect = node.getBoundingClientRect();
      const name = nameOf(node);
      tree.push({
        depth: level,
        name,
        ...(node.id && node.id.length <= 40 && !name.includes("#" + node.id)
          ? { id: node.id }
          : {}),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        visible: visible(node),
      });
    } while (walker.nextNode());
    const text =
      element instanceof HTMLElement ? element.innerText : element.textContent;
    return {
      name: nameOf(element),
      selector: selectorOf(element),
      matches: document.querySelectorAll(input.selector).length,
      similar: similarOf(element),
      box: {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.round(box.width),
        height: Math.round(box.height),
      },
      viewport: { width: innerWidth, height: innerHeight },
      visible: visible(element),
      attributes,
      state: readState(element),
      style: styleOf(element, true),
      text: clip((text ?? "").replace(/\s+/g, " ").trim(), 300),
      tree,
      truncated,
    };
  } catch (error) {
    return fail(error);
  }
}

const controlSelector = [
  "a[href]",
  "button",
  'input:not([type="hidden"])',
  "select",
  "textarea",
  "summary",
  "[onclick]",
  '[contenteditable="true"]',
  '[contenteditable=""]',
  ...[
    "button",
    "link",
    "tab",
    "menuitem",
    "checkbox",
    "radio",
    "switch",
    "option",
    "combobox",
    "slider",
    "textbox",
    "treeitem",
  ].map((role) => `[role="${role}"]`),
].join(", ");

// The panel a disclosure or tab opens, from Codex's flow inspector.
function controlled(control: Element) {
  if (
    control.localName === "summary" &&
    control.parentElement instanceof HTMLDetailsElement
  )
    return control.parentElement;
  const id = control.getAttribute("aria-controls");
  if (!id || id.length > 128 || /\s/.test(id)) return;
  return document.getElementById(id) ?? undefined;
}

function detailOf(control: Element) {
  if (control instanceof HTMLAnchorElement && control.href) {
    const url = new URL(control.href, location.href);
    const target =
      url.origin === location.origin
        ? url.pathname + url.search + url.hash
        : url.href;
    return "→ " + clip(target, 90);
  }
  if (control instanceof HTMLInputElement) {
    const value =
      control.type === "password"
        ? control.value
          ? "(filled)"
          : "empty"
        : control.value
          ? JSON.stringify(clip(control.value, 40))
          : "empty";
    return `input type=${control.type}, ${value}`;
  }
  if (control instanceof HTMLSelectElement)
    return "selected " + JSON.stringify(clip(control.value, 40));
  const panel = controlled(control);
  if (panel && panel !== control)
    return `controls ${nameOf(panel)} (${visible(panel) ? "visible" : "hidden"})`;
}

export function controls(input: {
  within?: string;
  query?: string;
  limit?: number;
}): ControlList | Failure {
  try {
    const root = input.within ? find(input.within) : document.body;
    if (!root) return fail(`No element matches ${input.within}.`);
    const limit = clamp(input.limit, 1, 300, 60);
    const query = input.query?.trim().toLowerCase();
    const list: ControlList["controls"] = [];
    const found: Element[] = [];
    let total = 0;
    let scanned = 0;
    let truncated = false;
    const walker = walk(root);
    while (walker.nextNode()) {
      if (++scanned > 8000) {
        truncated = true;
        break;
      }
      const element = walker.currentNode as Element;
      if (!element.matches(controlSelector) || !visible(element)) continue;
      // A control inside another control (an icon in a button) is the same target.
      if (found.some((outer) => outer.contains(element))) continue;
      found.push(element);
      const name = nameOf(element);
      if (query && !name.toLowerCase().includes(query)) continue;
      total++;
      if (list.length >= limit) continue;
      const box = element.getBoundingClientRect();
      list.push({
        name,
        selector: selectorOf(element),
        state: readState(element),
        detail: detailOf(element),
        offscreen:
          box.bottom < 0 ||
          box.right < 0 ||
          box.top > innerHeight ||
          box.left > innerWidth,
      });
    }
    return { controls: list, total, scanned, truncated };
  } catch (error) {
    return fail(error);
  }
}

const serialize = (value: unknown) => {
  if (value === undefined) return undefined;
  if (typeof value === "string") return clip(value, 2000);
  try {
    return clip(
      JSON.stringify(value, (_, item) =>
        item instanceof Element ? nameOf(item) : item,
      ) ?? String(value),
      2000,
    );
  } catch {
    return clip(String(value), 2000);
  }
};

// Pointer, mouse and click events in the order a person produces them, for
// sites that react to pointerdown or mousedown rather than click.
function press(target: Element) {
  const box = target.getBoundingClientRect();
  const init = {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: box.x + box.width / 2,
    clientY: box.y + box.height / 2,
    button: 0,
  };
  const pointer = { ...init, pointerType: "mouse", isPrimary: true };
  target.dispatchEvent(new PointerEvent("pointerdown", pointer));
  target.dispatchEvent(new MouseEvent("mousedown", init));
  if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  target.dispatchEvent(new PointerEvent("pointerup", pointer));
  target.dispatchEvent(new MouseEvent("mouseup", init));
  if (target instanceof HTMLElement) target.click();
  else target.dispatchEvent(new MouseEvent("click", init));
}

const stateAttributes = new Set([
  "aria-expanded",
  "aria-selected",
  "aria-pressed",
  "aria-checked",
  "aria-current",
  "aria-hidden",
  "aria-disabled",
  "open",
  "hidden",
  "disabled",
  "checked",
]);
const booleanAttributes = new Set(["open", "hidden", "disabled", "checked"]);
const ours = (node: Node) =>
  (node instanceof Element ? node : node.parentElement)?.closest(
    "tansy-overlay",
  ) != null;

export async function observe(input: {
  selector?: string;
  click?: string;
  js?: string;
  until?: string;
  wait?: number;
  limit?: number;
}): Promise<Observation | Failure> {
  try {
    const root = input.selector ? find(input.selector) : document.body;
    if (!root) return fail(`No element matches ${input.selector}.`);
    if (input.click && input.js) return fail("Pass click or js, not both.");
    const target = input.click ? find(input.click) : undefined;
    if (input.click && !target)
      return fail(`No element matches ${input.click}.`);
    if (input.until) find(input.until);
    const acting = !!(target || input.js);
    const wait = clamp(input.wait, 100, 30000, acting ? 4000 : 5000);
    const limit = clamp(input.limit, 20, 3000, 600);

    const ids = new WeakMap<Element, number>();
    const elements = new Map<number, Element>();
    let next = 1;
    const identify = (element: Element) => {
      let id = ids.get(element);
      if (id === undefined) {
        id = next++;
        ids.set(element, id);
        elements.set(id, element);
      }
      return id;
    };
    const before = sample(root, identify, limit);
    const url = location.href;
    const started = performance.now();

    // Every mutation inside the watched element, summarized at the end.
    const attributes = new Map<Element, Map<string, string | null>>();
    const added = new Set<Element>();
    const removed = new Map<
      Element,
      { parent: Element; name: string; kind: string }
    >();
    const texts = new Set<Element>();
    let mutations = 0;
    let omitted = 0;
    let last = started;
    const record = (records: MutationRecord[]) => {
      if (records.length) last = performance.now();
      for (const r of records) {
        if (ours(r.target)) continue;
        if (++mutations > 3000) {
          omitted++;
          continue;
        }
        if (r.type === "attributes" && r.target instanceof Element) {
          let changes = attributes.get(r.target);
          if (!changes) attributes.set(r.target, (changes = new Map()));
          if (!changes.has(r.attributeName!))
            changes.set(r.attributeName!, r.oldValue);
        } else if (r.type === "characterData") {
          if (r.target.parentElement) texts.add(r.target.parentElement);
        } else if (r.target instanceof Element) {
          for (const node of r.addedNodes) {
            if (!(node instanceof Element)) {
              if (node.nodeType === Node.TEXT_NODE) texts.add(r.target);
            } else if (removed.has(node)) removed.delete(node);
            else if (!ours(node)) added.add(node);
          }
          for (const node of r.removedNodes) {
            if (!(node instanceof Element)) {
              if (node.nodeType === Node.TEXT_NODE) texts.add(r.target);
            } else if (added.has(node)) added.delete(node);
            else if (!ours(node))
              removed.set(node, {
                parent: r.target,
                name: nameOf(node),
                kind: kind(node),
              });
          }
        }
      }
    };
    const watcher = new MutationObserver(record);
    watcher.observe(root, {
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      childList: true,
      characterData: true,
    });

    // Resource timing is page-wide. Count requests, never read them.
    const requests = { fetch: 0, xhr: 0 };
    const count = (entries: PerformanceEntry[]) => {
      for (const entry of entries) {
        if (entry.startTime < started) continue;
        const type = (entry as PerformanceResourceTiming).initiatorType;
        if (type === "fetch") requests.fetch++;
        if (type === "xmlhttprequest") requests.xhr++;
      }
    };
    const network = new PerformanceObserver((list) => count(list.getEntries()));
    network.observe({ type: "resource" });

    // Real user actions while watching, such as a click the agent asked for.
    const interactions: string[] = [];
    const listening = new AbortController();
    for (const type of ["click", "change", "submit"])
      root.addEventListener(
        type,
        (event) => {
          if (!event.isTrusted || !(event.target instanceof Element)) return;
          if (interactions.length < 12)
            interactions.push(`${type} on ${nameOf(event.target)}`);
        },
        { capture: true, passive: true, signal: listening.signal },
      );

    let action = `watched ${nameOf(root)} for ${wait} ms without acting`;
    let result: string | undefined;
    let error: string | undefined;
    try {
      if (target) {
        action = `clicked ${located(target)}`;
        press(target);
      } else if (input.js) {
        action = "ran JavaScript";
        const AsyncFunction = (async () => {}).constructor as new (
          body: string,
        ) => () => Promise<unknown>;
        let run: () => Promise<unknown>;
        try {
          run = new AsyncFunction("return (" + input.js + "\n)");
        } catch {
          run = new AsyncFunction(input.js);
        }
        result = serialize(await run());
      }
    } catch (thrown) {
      error = clip(String((thrown as Error)?.stack || thrown), 1000);
    }
    const acted = performance.now();
    last = Math.max(last, acted);

    const quiet = input.until ? 150 : 400;
    const ready = () => {
      if (!input.until) return true;
      const element = document.querySelector(input.until);
      return !!element && visible(element);
    };
    const busy = () =>
      !!(
        root.closest('[aria-busy="true"]') ||
        root.querySelector('[aria-busy="true"]')
      );
    const settled = await new Promise<boolean>((resolve) => {
      const tick = () => {
        const now = performance.now();
        if (!acting) {
          if (now - started >= wait) return resolve(true);
        } else if (
          now - acted >= 120 &&
          now - last >= quiet &&
          ready() &&
          !busy()
        )
          return resolve(true);
        if (now - started >= wait) return resolve(false);
        setTimeout(tick, 40);
      };
      setTimeout(tick, 40);
    });
    record(watcher.takeRecords());
    watcher.disconnect();
    count(network.takeRecords());
    network.disconnect();
    listening.abort();

    const after = sample(root, identify, limit);
    const changed = new Set<Element>();
    const fingerprint: string[] = [];

    const attributeLines: Observation["attributes"] = [];
    for (const [element, changes] of attributes) {
      if (!element.isConnected) continue;
      for (const [name, from] of changes) {
        const to = element.getAttribute(name);
        if (from === to) continue;
        changed.add(element);
        if (attributeLines.length < 40)
          attributeLines.push({
            target: located(element),
            name,
            from: from === null ? null : clip(from, 80),
            to: to === null ? null : clip(to, 80),
          });
        if (stateAttributes.has(name))
          fingerprint.push(
            booleanAttributes.has(name)
              ? `${kind(element)} ${name} ${from === null ? "absent" : "present"} → ${to === null ? "absent" : "present"}`
              : `${kind(element)} ${name} ${from ?? "unset"} → ${to ?? "unset"}`,
          );
      }
    }

    const insideAdded = (element: Element) => {
      for (
        let parent = element.parentElement;
        parent && parent !== root;
        parent = parent.parentElement
      )
        if (added.has(parent)) return true;
      return false;
    };
    const group = (entries: [Element, string][]) => {
      const groups = new Map<Element, string[]>();
      for (const [parent, name] of entries) {
        const items = groups.get(parent) ?? [];
        items.push(name);
        groups.set(parent, items);
      }
      return [...groups].slice(0, 20).map(([parent, items]): Grouped => ({
        parent: parent.isConnected ? located(parent) : nameOf(parent),
        items: items.slice(0, 6),
        count: items.length,
      }));
    };
    const top = [...added].filter((e) => e.isConnected && !insideAdded(e));
    for (const element of top) {
      changed.add(element);
      fingerprint.push(`added ${kind(element)}`);
    }
    const gone = [...removed].filter(([node]) => !node.isConnected);
    for (const [, entry] of gone) fingerprint.push(`removed ${entry.kind}`);

    const textLines: Observation["text"] = [];
    for (const element of texts) {
      if (!element.isConnected || added.has(element) || insideAdded(element))
        continue;
      changed.add(element);
      if (textLines.length < 12)
        textLines.push({
          target: located(element),
          now: clip(
            (element.textContent ?? "").replace(/\s+/g, " ").trim(),
            80,
          ),
        });
    }

    const diff = diffSnapshots(before, after, (id) => {
      const element = elements.get(id);
      if (!element) return false;
      for (const other of changed)
        if (other !== element && element.contains(other)) return true;
      return false;
    });
    const where = (node: Sample) => {
      const element = elements.get(node.id);
      return element?.isConnected
        ? `${node.name} (${selectorOf(element)}), ${node.width}×${node.height}`
        : node.name;
    };

    return {
      action,
      result,
      error,
      settled,
      elapsedMs: Math.round(performance.now() - started),
      url: location.href,
      urlChanged: location.href !== url,
      requests,
      interactions,
      attributes: attributeLines,
      added: group(top.map((e) => [e.parentElement ?? root, nameOf(e)])),
      removed: group(gone.map(([, entry]) => [entry.parent, entry.name])),
      text: textLines,
      shown: diff.shown.map(where),
      hidden: diff.hidden.map(where),
      other: diff.other.slice(0, 20),
      omitted,
      fingerprint: [...fingerprint, ...diff.fingerprint],
      sampled: Math.max(before.nodes.length, after.nodes.length),
      truncated: before.truncated || after.truncated,
    };
  } catch (error) {
    return fail(error);
  }
}
