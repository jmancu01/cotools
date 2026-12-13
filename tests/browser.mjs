import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { extensionId, install } from "../scripts/install.mjs";

const directory = mkdtempSync(join(tmpdir(), "cotools-"));
const extension = join(directory, "extension");
cpSync(resolve(".output/chrome-mv3"), extension, { recursive: true });
const id = extensionId(
  JSON.parse(readFileSync(join(extension, "manifest.json"))).key,
);
const profile = join(directory, "profile");
const config = {
  support: join(directory, "Cotools"),
  hosts: join(profile, "NativeMessagingHosts"),
  codex: resolve("tests/fake-codex.mjs"),
  claude: resolve("tests/fake-claude.mjs"),
};
// A video site with two Shorts shelves and a value only the page's own
// JavaScript can see.
const server = createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html" });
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
const launch = () =>
  chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    viewport: { width: 900, height: 700 },
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  });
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
  const done = () => panel.getByTitle("Send message").waitFor();
  const ready = () => panel.locator(".ready").waitFor();
  await panel.goto("chrome-extension://" + id + "/sidepanel.html");
  await ready();
  assert.equal(
    await panel.getByRole("status").getAttribute("title"),
    "Test CLI",
  );
  await panel.getByRole("note").waitFor();

  // Turn on Chrome's "Allow User Scripts" switch for Cotools.
  const settings = await context.newPage();
  await settings.goto("chrome://extensions/?id=" + id);
  await settings.locator("#allow-user-scripts").click();
  await settings.close();
  await panel.getByRole("note").waitFor({ state: "detached" });
  console.log("User scripts banner and toggle detection passed.");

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
  assert.equal(await site.evaluate(() => document.body.dataset.cotools), "on");
  if (process.env.COTOOLS_SCREENSHOT)
    await panel.screenshot({ path: process.env.COTOOLS_SCREENSHOT });
  console.log(
    "The agent saw the page, ran JavaScript, saved an app and verified it.",
  );

  await button("Apps").click();
  await panel.getByText("1 chat").waitFor();
  const toggle = panel.getByRole("switch", { name: "No Shorts" });
  await toggle.click();
  await shortsHidden(false);
  await site.reload();
  await shortsHidden(false);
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
  if (process.env.COTOOLS_APPS)
    await panel.screenshot({ path: process.env.COTOOLS_APPS });
  console.log("Apps, switches, app chats and app edits passed.");

  // Restart without the bridge. The saved app still runs.
  await context.close();
  install({ ...config, uninstall: true });
  context = await launch();
  // --load-extension reinstalls the unpacked extension on every launch, so
  // wait until the background has restored the registrations.
  const restarted = await context.newPage();
  await restarted.goto("chrome-extension://" + id + "/sidepanel.html");
  await restarted.waitForFunction(async () =>
    (await chrome.userScripts.getScripts()).some((s) => s.id.endsWith("-css")),
  );
  const offline = await context.newPage();
  offline.setDefaultTimeout(8000);
  await offline.goto(siteUrl);
  await offline.waitForFunction(() =>
    [...document.querySelectorAll(".short")].every(
      (e) => getComputedStyle(e).display === "none",
    ),
  );
  await restarted.getByRole("button", { name: "Reconnect" }).waitFor();
  install(config);
  await restarted.getByRole("button", { name: "Reconnect" }).click();
  await restarted.locator(".ready").waitFor();
  console.log("Saved apps run after a restart without the bridge.");

  await offline.bringToFront();
  await restarted.getByLabel("AI provider").selectOption("codex");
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

  await restarted.getByTitle("Apps").click();
  await restarted.getByRole("button", { name: /No Shorts v2/ }).click();
  await restarted.getByRole("button", { name: "Delete app" }).click();
  await restarted.getByRole("button", { name: "Delete app" }).click();
  await restarted.getByText("No apps yet").waitFor();
  await offline.waitForFunction(() =>
    [...document.querySelectorAll(".short")].every(
      (e) => getComputedStyle(e).display !== "none",
    ),
  );
  await restarted.getByTitle("Back to chat").click();
  await restarted.getByTitle("Chat history").click();
  await restarted.getByRole("button", { name: /Hide shorts/ }).waitFor();
  console.log("Deleting an app removes it and keeps its chats.");
} finally {
  await context?.close();
  server.close();
  rmSync(directory, { recursive: true, force: true });
}
