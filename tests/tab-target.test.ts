import assert from "node:assert/strict";
import { test } from "node:test";
import { runTool } from "../entrypoints/sidepanel/tools";

const target = { id: 7, windowId: 3, active: true };
const context = {
  tabId: target.id,
  onSaved: () => assert.fail("Unexpected save"),
};

test("missing and closed targets never fall back to the active tab", async () => {
  Object.assign(globalThis, {
    browser: {
      tabs: {
        get: async () => {
          throw new Error("Closed");
        },
      },
    },
  });
  for (const name of [
    "run_js",
    "inspect",
    "list_controls",
    "observe",
    "navigate",
    "save_app",
    "screenshot",
  ]) {
    for (const tabId of [undefined, target.id]) {
      const result = await runTool(name, {}, { ...context, tabId });
      assert.equal(result.isError, true);
      assert.match(JSON.stringify(result.content), /Send a new message/);
    }
  }
});

test("screenshots skip inactive targets and discard captures interrupted by tab switches", async () => {
  type Listener = (tab: { windowId: number; tabId: number }) => void;
  const listeners = new Set<Listener>();
  let active = false;
  let captures = 0;
  const tabs = {
    get: async () => ({ ...target, active }),
    onActivated: {
      addListener: (fn: Listener) => listeners.add(fn),
      removeListener: (fn: Listener) => listeners.delete(fn),
    },
    async captureVisibleTab(windowId: number) {
      captures++;
      // Switch away and back. A check of only the final active ID would pass.
      for (const tabId of [8, target.id])
        for (const fn of listeners) fn({ windowId, tabId });
      return "unrelated image";
    },
  };
  Object.assign(globalThis, { browser: { tabs } });
  for (active of [false, true]) {
    const result = await runTool("screenshot", {}, context);
    assert.equal(result.isError, true);
    assert.match(
      JSON.stringify(result.content),
      /Screenshot unavailable.*inspect/,
    );
    assert.equal(
      result.content.some((part) => part.type === "image"),
      false,
    );
    assert.equal(captures, active ? 1 : 0);
    assert.equal(listeners.size, 0);
  }
});
