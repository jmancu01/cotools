// Drives a throwaway headless Chrome (temporary profile) over the DevTools pipe. No dependencies.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function launch(extensionDir) {
  const bin = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-profile-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default/Preferences'), JSON.stringify({ download: { default_directory: path.join(profile, 'downloads'), prompt_for_download: false } }));
  const child = spawn(bin, ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
    `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1200,800'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const pending = new Map();
  let id = 0, buffer = '';
  child.stdio[4].on('data', d => {
    buffer += d;
    const parts = buffer.split('\0');
    buffer = parts.pop();
    for (const p of parts) {
      const m = JSON.parse(p);
      const wait = pending.get(m.id);
      if (!wait) continue;
      pending.delete(m.id);
      m.error ? wait.reject(new Error(m.error.message)) : wait.resolve(m.result);
    }
  });
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });

  const attach = async targetId => {
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    const ev = async expression => {
      const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expression, ms = 8000) => {
      const end = Date.now() + ms;
      let value;
      while (Date.now() < end) {
        value = await ev(expression).catch(() => undefined);
        if (value) return value;
        await sleep(150);
      }
      throw new Error('Timed out waiting for: ' + expression);
    };
    const shot = async file => fs.writeFileSync(file, Buffer.from((await cdp('Page.captureScreenshot', {}, sessionId)).data, 'base64'));
    return { ev, until, shot, targetId, sessionId };
  };
  const open = async url => {
    const { targetId } = await cdp('Target.createTarget', { url });
    const tab = await attach(targetId);
    await tab.until('document.readyState === "complete"');
    return tab;
  };
  const close = async () => { child.kill(); await sleep(500); fs.rmSync(profile, { recursive: true, force: true }); };

  const { id: extensionId } = await cdp('Extensions.loadUnpacked', { path: extensionDir });
  // Flip "Allow User Scripts" in this temporary profile only.
  const settings = await open('chrome://extensions');
  await settings.until('!!chrome.developerPrivate');
  await settings.ev(`chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode: true})`);
  await settings.ev(`chrome.developerPrivate.updateExtensionConfiguration({extensionId: '${extensionId}', userScriptsAccess: true})`);
  await settings.ev(`chrome.developerPrivate.reload('${extensionId}', {failQuietly: true})`);
  await sleep(1000);
  return { cdp, open, attach, close, extensionId };
}
