import { siteThemes } from "./site-themes.mjs";
import { pageTools } from "./page-tools.mjs";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  cpSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { extensionId, install } from "../scripts/install.mjs";

const directory = mkdtempSync(join(tmpdir(), "cotools-"));
// The test panel runs in a tab. Simulate the toolbar's grant only for our fixture.
const extension = join(directory, "extension");
cpSync(resolve(".output/chrome-mv3"), extension, { recursive: true });
const manifestPath = join(extension, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.host_permissions = ["https://shop.test/*", "https://x.com/*"];
writeFileSync(manifestPath, JSON.stringify(manifest));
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
let context;
try {
  install(config);
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      viewport: { width: 370, height: 740 },
      args: [
        "--disable-extensions-except=" + extension,
        "--load-extension=" + extension,
      ],
    });
  context = await launch();
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto("chrome-extension://" + id + "/sidepanel.html");
  const ready = () => page.locator(".ready").waitFor();
  const message = page.getByRole("textbox");
  async function send(text) {
    await message.fill(text);
    await message.press("Enter");
  }
  const done = () => page.getByTitle("Send message").waitFor();
  try {
    await ready();
  } catch (error) {
    console.error(await page.locator("body").innerText());
    throw error;
  }
  assert.equal(
    await page.getByRole("status").getAttribute("title"),
    "Test CLI",
  );
  if (process.env.COTOOLS_SCREENSHOT)
    await page.screenshot({ path: process.env.COTOOLS_SCREENSHOT });
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  assert.equal(
    await page.evaluate(
      async () =>
        (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick,
    ),
    false,
  );
  await send("Hi");
  await page.getByText("Hello 🌊", { exact: true }).waitFor();
  await done();
  await page.reload();
  await ready();
  await send("Remember?");
  await page.getByText("Resumed conversation").waitFor();
  await done();
  await page.getByTitle("New chat").click();
  await send("Wait");
  await page.getByText("Hello 🌊").waitFor();
  await page.getByTitle("Stop response").click();
  await done();
  await send("Fail");
  await page.getByRole("alert").waitFor();
  await page.getByTitle("New chat").click();
  await send("Wait");
  await page.getByText("Hello 🌊").waitFor();
  await page.reload();
  await ready();
  await send("Continue");
  await page.getByText("Resumed conversation").waitFor();
  await done();
  await page.getByTitle("Chat history").click();
  assert.equal(await page.getByTitle("Remove from history").count(), 3);
  await page.getByTitle("Remove from history").first().click();
  assert.equal(await page.getByTitle("Remove from history").count(), 2);
  install({ ...config, uninstall: true });
  await page.reload();
  await page.getByRole("button", { name: "Reconnect" }).waitFor();
  install(config);
  await page.getByRole("button", { name: "Reconnect" }).click();
  await ready();
  assert.equal(
    await page.getByRole("status").getAttribute("title"),
    "Test CLI",
  );
  console.log(
    "Extension chat, resume, cancel, errors, close during streaming, history and reconnect passed.",
  );
  const provider = page.getByLabel("AI provider");
  await provider.selectOption("codex");
  await ready();
  assert.equal(
    await page.getByRole("status").getAttribute("title"),
    "codex-cli test",
  );
  await send("Test Codex");
  await page
    .locator(".assistant")
    .getByText("Test Codex", { exact: true })
    .waitFor();
  await done();
  await page.reload();
  await ready();
  assert.equal(await provider.inputValue(), "codex");
  await send("Again");
  await page.getByText("Resumed", { exact: true }).waitFor();
  await done();
  await page.getByTitle("Chat history").click();
  await page.locator(".title").filter({ hasText: "Hi" }).first().click();
  await ready();
  assert.equal(await provider.inputValue(), "claude");
  await page.getByTitle("New chat").click();
  console.log("Provider switching, isolation and Codex resume passed.");
  await pageTools(context, page, (enabled) =>
    install({ ...config, uninstall: !enabled }),
  );
  await siteThemes(
    context,
    page,
    async () => {
      await context.close();
      install({ ...config, uninstall: true });
      context = await launch();
      return context;
    },
    () => install(config),
  );
} finally {
  await context?.close();
  rmSync(directory, { recursive: true, force: true });
}
