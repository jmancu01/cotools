// Open a real Chrome side panel with a cached worker from before background
// chat existed, then update the unpacked files without reloading the worker.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launch, sleep } from "./chrome.mjs";

const extension = mkdtempSync(join(tmpdir(), "tansy-upgrade-"));
const build = resolve("build/chrome");
let chrome;
try {
  cpSync(process.env.TANSY_PREVIOUS_EXTENSION || build, extension, {
    recursive: true,
  });
  if (!process.env.TANSY_PREVIOUS_EXTENSION) {
    // A working extension with no chat listener. The native CLI status
    // probe still succeeds, as it did before the worker owned chat.
    writeFileSync(
      join(extension, "background.js"),
      "chrome.runtime.onInstalled.addListener(() => {});",
    );
  }
  chrome = await launch(extension, {
    claude: resolve("tests/fake-claude.mjs"),
  });
  const base = "chrome-extension://" + chrome.extensionId + "/";
  async function target(type, path, except) {
    for (let i = 0; i < 100; i++) {
      const { targetInfos } = await chrome.cdp("Target.getTargets", {
        filter: [{}],
      });
      const found = targetInfos.find(
        (t) =>
          t.type === type && t.url === base + path && t.targetId !== except,
      );
      if (found) return found.targetId;
      await sleep(100);
    }
    throw new Error("No new Chrome target for " + path);
  }
  async function openPanel(welcome) {
    await welcome.ev(
      "chrome.windows.getCurrent().then(w=>chrome.sidePanel.open({windowId:w.id}))",
    );
    const panel = await chrome.attach(await target("page", "sidepanel.html"));
    await panel.until('!!document.querySelector("#msg")');
    return panel;
  }
  async function type(panel) {
    await panel.ev(`(()=>{
      const el=document.querySelector("#msg");
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,"Hi");
      el.dispatchEvent(new Event("input",{bubbles:true}));
    })()`);
  }
  const old = await target("service_worker", "background.js");
  cpSync(build, extension, { recursive: true });
  const stale = await openPanel(await chrome.open(base + "welcome.html"));
  await type(stale);
  await stale.until(
    'document.body.innerText.includes("Reload Tansy") && document.querySelector(".err button") !== null',
  );
  assert.equal(
    await stale.ev('document.querySelector("button[type=submit]").disabled'),
    true,
  );
  await stale.ev('document.querySelector("#ask").requestSubmit()');
  assert.equal(await stale.ev('document.querySelector("#msg").value'), "Hi");
  assert.equal(
    await stale.ev('document.body.innerText.includes("Connection lost")'),
    false,
  );
  assert.equal(
    await stale.ev(
      'chrome.storage.local.get("chats").then(s=>s.chats?.length??0)',
    ),
    0,
  );
  await stale.ev('document.querySelector(".err button").click()');
  await target("service_worker", "background.js", old);
  const welcome = await chrome.open(base + "welcome.html");
  const panel = await openPanel(welcome);
  await panel.until('!!document.querySelector(".ready")');
  await type(panel);
  await panel.ev('document.querySelector("button[type=submit]").click()');
  await panel.until('document.body.innerText.includes("Hello 🌊")');
  await panel.until(
    'chrome.storage.local.get("chats").then(({chats})=>chats?.length===1 && chats[0].messages.length===2 && !chats[0].interrupted)',
  );
  console.log(
    "The native side panel blocks sends to an outdated worker and recovers after reloading Tansy.",
  );
} finally {
  await chrome?.close();
  rmSync(extension, { recursive: true, force: true });
}
