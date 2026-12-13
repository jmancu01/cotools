// A fresh profile, no connector, no provider and no user scripts.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { launch } from './chrome.mjs';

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
  await welcome.ev('chrome.sidePanel.open = async () => {}');
  await click('[data-connect]');
  await click('[data-change]');
  await click('[data-apps]');
  const panel = await chrome.open(base + 'sidepanel.html');
  await panel.until('!!document.querySelector("[data-template]")');
  console.log('  ok   Templates without a model');
} finally {
  await chrome.close();
}
