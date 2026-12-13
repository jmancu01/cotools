import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { extensionId, install } from "../scripts/install.mjs";

const directory = mkdtempSync(join(tmpdir(), "tansy-"));
const extension = join(directory, "extension");
cpSync(resolve(".output/chrome-mv3"), extension, { recursive: true });
const id = extensionId(
  JSON.parse(readFileSync(join(extension, "manifest.json"))).key,
);
const profile = join(directory, "profile");
const config = {
  support: join(directory, "Tansy"),
  hosts: join(profile, "NativeMessagingHosts"),
  codex: resolve("tests/fake-codex.mjs"),
  claude: resolve("tests/fake-claude.mjs"),
};
// A details card that loads its items with fetch, and a replica that renders
// the same items locally.
const flow = `<!doctype html><html><head><title>Flow</title>
<style>body{font:16px system-ui;margin:0;padding:12px}.card{border:1px solid #ccc;margin:8px;padding:8px;width:300px}</style></head>
<body><h1>Flow</h1>
<div class="card" id="original"><button id="open" aria-expanded="false" aria-controls="details">Details</button><section id="details" hidden><ul id="items"></ul></section></div>
<div class="card" id="replica"><button id="open2" aria-expanded="false" aria-controls="details2">Details</button><section id="details2" hidden><ul id="items2"></ul></section></div>
<script>
const $ = (id) => document.getElementById(id);
const item = (text) => Object.assign(document.createElement("li"), { textContent: text });
$("open").addEventListener("click", async () => {
  const items = await (await fetch("/items")).json();
  $("items").replaceChildren(...items.map(item));
  $("open").setAttribute("aria-expanded", "true");
  $("details").hidden = false;
});
$("open2").addEventListener("click", () => {
  for (const text of ["Shipping", "Returns"]) $("items2").append(item(text));
  $("open2").setAttribute("aria-expanded", "true");
  $("details2").hidden = false;
});
</script></body></html>`;
// A video site with two Shorts shelves and a value only the page's own
// JavaScript can see.
const server = createServer((req, res) => {
  if (req.url === "/items") {
    res.writeHead(200, { "Content-Type": "application/json" });
    setTimeout(() => res.end(JSON.stringify(["Shipping", "Returns"])), 150);
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html" });
  if (req.url === "/flow") return res.end(flow);
  res.end(`<!doctype html><html><head><title>Videos</title>
<style>body{font:16px system-ui;margin:0}.short{background:#fdd;height:120px;margin:8px}.video{background:#ddf;height:80px;margin:8px}</style>
<script>window.pageValue = 42</script></head>
<body><h1>Home</h1><section class="video">Video one</section><section class="short">Short one</section>
<section class="video">Video two</section><section class="short">Short two</section></body></html>`);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const siteUrl = "http://127.0.0.1:" + server.address().port + "/";

let context;
// TANSY_CHROME=1 uses the installed Google Chrome, which only loads an
// unpacked extension over the DevTools protocol.
const installed = !!process.env.TANSY_CHROME;
const launch = async () => {
  const context = await chromium.launchPersistentContext(profile, {
    channel: installed ? "chrome" : "chromium",
    headless: true,
    viewport: { width: 900, height: 700 },
    ignoreDefaultArgs: installed ? ["--disable-extensions"] : [],
    args: installed
      ? ["--enable-unsafe-extension-debugging"]
      : [
          "--disable-extensions-except=" + extension,
          "--load-extension=" + extension,
        ],
  });
  if (installed) {
    const session = await context.browser().newBrowserCDPSession();
    await session.send("Extensions.loadUnpacked", { path: extension });
  }
  return context;
};
try {
  install(config);
  context = await launch();
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 380, height: 720 });
  panel.setDefaultTimeout(8000);
  panel.on("pageerror", (error) => console.error(error.message));
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const message = panel.getByRole("textbox", { name: "Message" });
  async function send(text) {
    await message.fill(text);
    await message.press("Enter");
  }
  // Apps and history live in the header menu, the picker in the + menu and the
  // agent in the model menu.
  const fromMenu = async (page, name) => {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.locator("#recents").getByTitle(name).click();
  };
  const pickElement = async () => {
    await button("Add").click();
    await panel.locator("#more button").click();
  };
  const done = () => panel.getByTitle("Send message").waitFor();
  const ready = () => panel.locator(".ready").waitFor();
  await panel.goto("chrome-extension://" + id + "/sidepanel.html");
  await ready();
  assert.equal(
    await panel.getByRole("status").getAttribute("title"),
    "Test CLI",
  );
  await panel.getByRole("note").waitFor();

  // Turn on Chrome's "Allow User Scripts" switch for Tansy.
  const settings = await context.newPage();
  await settings.goto("chrome://extensions/?id=" + id);
  await settings.locator("#allow-user-scripts").click();
  await settings.close();
  await panel.getByRole("note").waitFor({ state: "detached" });
  console.log("User scripts banner and toggle detection passed.");

  const height = () => message.evaluate((el) => el.clientHeight);
  const initialHeight = await height();
  await message.fill("One\nTwo\nThree\nFour");
  assert.ok((await height()) > initialHeight);
  await message.fill("Line\n".repeat(50));
  assert.ok(await message.evaluate((el) => el.scrollHeight > el.clientHeight));
  await message.fill("");
  assert.equal(await height(), initialHeight);

  await send("Hi");
  await panel.getByText("Hello 🌊", { exact: true }).waitFor();
  await done();
  await panel.reload();
  await ready();
  await send("Again");
  await panel.getByText("Resumed conversation").waitFor();
  await done();
  await panel.getByTitle("New chat").click();
  await send("Wait");
  await panel.getByText("Hello 🌊").waitFor();
  await panel.getByTitle("Stop response").click();
  await done();
  await send("Fail");
  await panel.getByText(/Fake failure detail/).waitFor();
  console.log("Chat, resume, stop and error details passed.");

  const site = await context.newPage();
  site.setDefaultTimeout(8000);
  await site.goto(siteUrl);
  await site.bringToFront();
  const shortsHidden = (hidden) =>
    site.waitForFunction(
      (hidden) =>
        [...document.querySelectorAll(".short")].every(
          (e) => (getComputedStyle(e).display === "none") === hidden,
        ),
      hidden,
    );
  await shortsHidden(false);
  await panel.getByTitle("New chat").click();
  await send("Hide shorts");
  try {
    await panel
      .getByText("Saved No Shorts. Verified: none on")
      .waitFor({ timeout: 20000 });
  } catch (error) {
    console.error(await panel.locator("main").innerText());
    throw error;
  }
  await panel.getByText("Looked at the page").first().waitFor();
  await panel.locator(".scope").getByText("No Shorts").waitFor();
  await shortsHidden(true);
  await site.reload();
  await shortsHidden(true);
  assert.equal(await site.evaluate(() => document.body.dataset.tansy), "on");
  if (process.env.TANSY_SCREENSHOT)
    await panel.screenshot({ path: process.env.TANSY_SCREENSHOT });
  console.log(
    "The agent saw the page, ran JavaScript, saved an app and verified it.",
  );

  await site.goto(siteUrl + "flow");
  await panel.getByTitle("New chat").click();
  await send("Inspect details");
  await site.waitForFunction(() => document.body.dataset.waiting === "true");
  const other = await context.newPage();
  await other.goto(siteUrl);
  await other.bringToFront();
  await site.evaluate(() => document.dispatchEvent(new Event("continue-test")));
  try {
    await panel
      .getByText(/^Inspected o\d+: the replica matches\.$/)
      .waitFor({ timeout: 20000 });
  } catch (error) {
    console.error(await panel.locator("main").innerText());
    throw error;
  }
  await panel.getByText("Listed controls").first().waitFor();
  await panel.getByText("Observed what changed").first().waitFor();
  await done();
  assert.equal(
    await site.locator("#open").getAttribute("aria-expanded"),
    "true",
  );
  assert.equal(await other.title(), "Videos");
  await send("Read the new tab");
  await panel.getByText("New target is Videos").waitFor();
  await done();
  await other.close();
  await site.bringToFront();
  console.log(
    "The agent inspected the original tab in the background, skipped capture and retargeted on the next message.",
  );

  // Pick an element. The selecting click must not reach the page.
  await site.reload();
  const overlay = (present) =>
    site.waitForFunction(
      (present) => !!document.querySelector("tansy-overlay") === present,
      present,
    );
  await panel.getByTitle("New chat").click();
  await pickElement();
  await panel.locator(".picking").waitFor();
  await overlay(true);
  await panel.keyboard.press("Escape");
  await panel.locator(".picking").waitFor({ state: "detached" });
  await overlay(false);
  await pickElement();
  await overlay(true);
  const box = await site.locator("#open").boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await site.mouse.move(x - 4, y);
  await site.mouse.move(x, y);
  const selected = (kind) =>
    site.locator(`tansy-overlay[data-selected="${kind}"]`).waitFor({
      state: "attached",
    });
  await selected("button");
  if (process.env.TANSY_OVERLAY) {
    await site.waitForTimeout(500);
    await site.screenshot({ path: process.env.TANSY_OVERLAY });
    await panel.screenshot({ path: process.env.TANSY_PICKING });
  }
  // Arrow keys in the panel adjust the selection on the page.
  await panel.keyboard.press("ArrowUp");
  await selected("div");
  await panel.keyboard.press("ArrowDown");
  await selected("button");
  await site.mouse.click(x, y);
  const chip = panel.locator(".composer .pick");
  await chip.getByText("button", { exact: true }).waitFor();
  await chip.getByText("Details").waitFor();
  assert.equal(
    await site.locator("#open").getAttribute("aria-expanded"),
    "false",
  );
  assert.equal(await panel.locator(".picking").count(), 0);
  await overlay(false);
  await message.fill("Make these green");
  await chip.getByRole("button", { name: "+1" }).click();
  await chip.getByRole("button", { name: "All 2" }).waitFor();
  assert.equal(await message.inputValue(), "Make these green");
  assert.equal(await panel.locator(".user").count(), 0);
  if (process.env.TANSY_COMPOSER) {
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: process.env.TANSY_COMPOSER });
  }
  await message.fill("");
  assert.equal(
    await message.getAttribute("placeholder"),
    "What should happen to these?",
  );
  await send("What is this?");
  await panel
    .getByText('You picked button "Details" and its twin')
    .waitFor({ timeout: 20000 });
  assert.equal(await chip.count(), 0);
  const sent = panel.locator(".user .pick");
  await sent.getByText("All 2").waitFor();
  await sent.hover();
  await overlay(true);
  if (process.env.TANSY_PICK)
    await panel.screenshot({ path: process.env.TANSY_PICK });
  console.log(
    "The picker selects without clicking, adjusts, cancels, groups and highlights.",
  );

  await message.hover();
  await overlay(false);
  await message.fill("Unsent draft");
  await pickElement();
  await overlay(true);
  await site.mouse.move(x - 4, y);
  await site.mouse.move(x, y);
  await selected("button");
  await site.mouse.click(x, y);
  await chip.getByText("Details").waitFor();
  await button("Menu").click();
  await panel
    .locator("#past")
    .getByText("Hide shorts", { exact: true })
    .click();
  await panel.locator(".scope").getByText("No Shorts").waitFor();
  assert.equal(await message.inputValue(), "");
  assert.equal(await chip.count(), 0);
  console.log("Recent chats open without the previous draft or selections.");

  // Reconciliation in either runtime must preserve the other's registrations.
  const htmlTool = async (page, type) => {
    const reply = await page.evaluate(async (type) => {
      const html =
        '<!-- toolsmith {"name":"Mark videos","ui":false,"matches":["http://127.0.0.1/*"]} -->' +
        '<script>document.body.dataset.videos = "marked"; tk.onCleanup(() => delete document.body.dataset.videos);</script>';
      return chrome.runtime.sendMessage({ type, id: "mark-videos", html });
    }, type);
    assert.equal(reply.ok, true, reply.error);
  };
  const marked = (page) =>
    page.waitForFunction(() => document.body.dataset.videos === "marked");
  await site.goto(siteUrl);
  await site.locator(".short").first().waitFor({ state: "attached" });
  await htmlTool(panel, "save");
  await htmlTool(panel, "run");
  await marked(site);
  await fromMenu(panel, "Apps");
  await panel.getByText("1 chat").waitFor();
  const toggle = panel.getByRole("switch", { name: "No Shorts" });
  await toggle.click();
  await shortsHidden(false);
  await site.reload();
  await shortsHidden(false);
  await marked(site);
  await toggle.click();
  await shortsHidden(true);
  await panel.getByRole("button", { name: /No Shorts/ }).click();
  await button("New chat about this app").click();
  await panel.locator(".scope").getByText("No Shorts").waitFor();
  await send("Rename the app");
  await panel.getByText("Renamed the app.").waitFor();
  await panel.locator(".scope").getByText("No Shorts v2").waitFor();
  await panel.locator(".scope").click();
  await panel.getByRole("button", { name: /Hide shorts/ }).waitFor();
  await panel.getByRole("button", { name: /Rename the app/ }).waitFor();
  if (process.env.TANSY_APPS)
    await panel.screenshot({ path: process.env.TANSY_APPS });
  console.log("Apps, switches, app chats and app edits passed.");

  await button("Undo to v1").click();
  await button("Redo to v2").click();
  await button("Remove Hide Shorts with AI").click();
  await panel
    .getByText("Removed Shorts and kept the marker.")
    .waitFor({ timeout: 12500 })
    .catch(async (error) => {
      console.error(await panel.locator("body").innerText());
      throw error;
    });
  await shortsHidden(false);
  assert.equal(await site.evaluate(() => document.body.dataset.tansy), "on");
  const savedApp = () =>
    panel.evaluate(
      async () => (await chrome.storage.local.get("apps")).apps[0],
    );
  const edited = await savedApp();
  assert.equal(edited.version, 3);
  assert.deepEqual(
    edited.features.map((f) => f.id),
    ["marker"],
  );
  assert.equal(edited.previous.version, 2);
  assert(!edited.previous.previous);
  await button("Undo to v2").click();
  await button("Redo to v3").waitFor();
  await shortsHidden(true);
  await marked(site);
  console.log(
    "Selective feature removal, failed checks and one-click undo passed.",
  );

  // Restart without the bridge. The saved app still runs.
  await context.close();
  install({ ...config, uninstall: true });
  context = await launch();
  // --load-extension reinstalls the unpacked extension on every launch, so
  // wait until the background has restored the registrations.
  if (installed) {
    // Loading it over the protocol again turns "Allow User Scripts" back off.
    const toggle = await context.newPage();
    await toggle.goto("chrome://extensions/?id=" + id);
    const allow = toggle.locator("#allow-user-scripts");
    if (!(await allow.locator("cr-toggle").isChecked())) await allow.click();
    await toggle.close();
  }
  const restarted = await context.newPage();
  await restarted.goto("chrome-extension://" + id + "/sidepanel.html");
  await restarted.waitForFunction(
    async () =>
      (await chrome.userScripts.getScripts()).some((s) =>
        s.id.endsWith("-css"),
      ) &&
      (await chrome.userScripts.getScripts()).some(
        (s) => s.id === "tool:mark-videos",
      ),
  );
  const offline = await context.newPage();
  offline.setDefaultTimeout(8000);
  await offline.goto(siteUrl);
  await offline.waitForFunction(() =>
    [...document.querySelectorAll(".short")].every(
      (e) => getComputedStyle(e).display === "none",
    ),
  );
  await marked(offline);
  await htmlTool(restarted, "stop");
  await offline.waitForFunction(() => !document.body.dataset.videos);
  await offline.reload();
  await offline.waitForFunction(
    () => getComputedStyle(document.querySelector(".short")).display === "none",
  );
  await htmlTool(restarted, "run");
  await marked(offline);
  console.log("Apps and HTML tools coexist across edits, stop and restart.");
  await restarted.getByRole("button", { name: "Reconnect" }).waitFor();
  await restarted.getByRole("button", { name: "Redo to v3" }).click();
  await restarted.getByRole("button", { name: "Undo to v2" }).click();
  await restarted.getByRole("button", { name: "Redo to v3" }).waitFor();
  await offline.waitForFunction(
    () => getComputedStyle(document.querySelector(".short")).display === "none",
  );
  install(config);
  await restarted.getByRole("button", { name: "Reconnect" }).click();
  await restarted.locator(".ready").waitFor();
  console.log("Saved apps run after a restart without the bridge.");

  await offline.bringToFront();
  await restarted.getByRole("button", { name: "AI provider" }).click();
  await restarted.locator("#models").getByText("Codex").click();
  await restarted.locator(".ready").waitFor();
  assert.equal(
    await restarted.getByRole("status").getAttribute("title"),
    "codex-cli test",
  );
  const codexMessage = restarted.getByRole("textbox", { name: "Message" });
  await codexMessage.fill("Codex tools");
  await codexMessage.press("Enter");
  await restarted.getByText(/Codex saw image\/jpeg, text/).waitFor();
  console.log("Codex uses the browser tools.");

  await fromMenu(restarted, "Apps");
  await restarted.getByRole("button", { name: /No Shorts v2/ }).click();
  await restarted.getByRole("button", { name: "Delete app" }).click();
  await restarted.getByRole("button", { name: "Delete app" }).click();
  await restarted.getByText("No apps yet").waitFor();
  await offline.waitForFunction(() =>
    [...document.querySelectorAll(".short")].every(
      (e) => getComputedStyle(e).display !== "none",
    ),
  );
  await marked(offline);
  await htmlTool(restarted, "remove");
  await offline.waitForFunction(() => !document.body.dataset.videos);
  await restarted.getByTitle("Back to chat").click();
  await fromMenu(restarted, "Chat history");
  await restarted.getByRole("button", { name: /Hide shorts/ }).waitFor();
  console.log("Deleting an app removes it and keeps its chats.");
} finally {
  await context?.close();
  server.close();
  rmSync(directory, { recursive: true, force: true });
}
