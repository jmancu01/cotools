// A fresh profile, no connector, no provider and no user scripts. Stub Chrome's
// Prompt API so the suite works on machines that cannot download Gemini Nano.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { launch, modelPage } from './chrome.mjs';

const chrome = await launch(resolve('build/chrome'));
try {
  const base = 'chrome-extension://' + chrome.extensionId + '/';
  const permissions = await chrome.open('chrome://extensions');
  await permissions.ev(`chrome.developerPrivate.updateExtensionConfiguration({extensionId:'${chrome.extensionId}',userScriptsAccess:false})`);
  const welcome = await chrome.open(base + 'welcome.html');
  const click = async selector => {
    await welcome.until(`!!document.querySelector('${selector}:enabled')`);
    await welcome.ev(`document.querySelector('${selector}').click()`);
  };
  await welcome.ev(`
    chrome.sidePanel.open = async () => {};
    window.availability = 'unavailable';
    void Object.defineProperty(window, 'LanguageModel', {value:{
      availability: async () => window.availability,
      create: async ({monitor,signal}) => {
        window.download = signal;
        monitor({addEventListener: (_, report) => report({loaded:0.35})});
        await new Promise((resolve, reject) => {
          window.finish = resolve;
          window.fail = reject;
        });
        return {destroy() { window.destroyed = true; }};
      }
    }});
  `);
  await click('[data-connect]');
  await click('[data-change]');
  await click('[data-apps]');
  assert.equal(await welcome.ev('!!document.querySelector("[data-nano]")'), false);
  let panel = await chrome.open(base + 'sidepanel.html');
  await panel.until('!!document.querySelector("[data-template]")');
  console.log('  ok   Templates without a model');
  await welcome.ev("window.availability = 'downloadable'");
  await click('[data-connect]');
  await click('[data-change]');
  await click('[data-nano]');
  await welcome.until('document.body.innerText.includes("35%")');
  await click('[data-change]');
  await welcome.ev('window.finish()');
  await welcome.until('window.download.aborted && window.destroyed');
  const provider = () => welcome.ev('chrome.storage.local.get("settings").then(r=>r.settings?.provider)');
  assert.equal(await provider(), undefined);
  await click('[data-nano]');
  await welcome.ev('window.fail(new Error("Network error"))');
  await welcome.until('!!document.querySelector("#error").textContent');
  assert.equal(await provider(), undefined);
  console.log('  ok   Cancel and retry without committing a model');
  await click('[data-nano]');
  await welcome.ev('window.availability = "available"; window.finish()');
  await click('[data-example]');
  assert.equal(await provider(), 'builtin');
  await panel.until('document.querySelector("#msg")?.value.includes("five-minute timer") && document.querySelector(".ready .model")?.innerText.includes("Gemini Nano")');
  const model = await modelPage(chrome,panel);
  await model.ev(`
    void Object.defineProperty(window, 'LanguageModel', {value:{
      availability: async () => 'available',
      create: async ({initialPrompts}) => {
        window.initialPrompts = initialPrompts;
        return {
          destroy() { window.released = true; },
          promptStreaming(input) {
            window.request = input;
            return new ReadableStream({start(c) {
              window.finishGeneration = () => {
                c.enqueue('Review this timer.\\n<!-- tansy {"name":"Timer","surface":"panel"} -->');
                c.enqueue('<p>05:00</p>');
                c.close();
              };
            }});
          }
        };
      }
    }});
  `);
  await panel.ev(`
    document.querySelector("button[type=submit]").click();
  `);
  await model.until('!!window.finishGeneration');
  await chrome.cdp('Target.closeTarget',{targetId:panel.targetId});
  await model.ev('window.finishGeneration()');
  await model.until('window.released');
  await welcome.until('chrome.storage.local.get("chats").then(({chats})=>chats?.[0]?.appKeys.length && !chats[0].interrupted)');
  panel = await chrome.open(base + 'sidepanel.html');
  await panel.until('!!document.querySelector("[data-tool-block]")');
  assert.equal(await model.ev('window.request'), 'Build a five-minute timer in the side panel');
  assert.ok(await model.ev('window.initialPrompts[0].content.length < 2500'));
  const [chat] = await panel.until('chrome.storage.local.get("chats").then(r=>r.chats?.[0]?.appKeys.length && r.chats)');
  assert.equal(chat.api, 'builtin');
  assert.equal(chat.access, 'restricted');
  assert.equal(chat.sessionId, undefined);
  console.log('  ok   Nano example opens a restricted chat and saves a reviewable app');
  await click('[data-connect]');
  await welcome.until('!!document.querySelector("[data-agent]")');
  assert.equal(await provider(), 'builtin');
  console.log('  ok   Opening connector setup keeps Nano selected');
} finally {
  await chrome.close();
}
