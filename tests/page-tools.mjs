import assert from "node:assert/strict";

export async function pageTools(context, panel, bridge) {
  const site = await context.newPage();
  site.setDefaultTimeout(4500);
  await site.route("https://*.test/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><body><h1>Catalog</h1><main id="inventory">
 <article class="private-class" data-id="42">SECRET_PRODUCT one</article>
 <article class="private-class" data-id="55">SECRET_PRODUCT two</article>
 <article class="private-class" data-id="56">SECRET_PRODUCT three</article>
 <article class="private-class" data-id="57">SECRET_PRODUCT four</article>
 </main></body></html>`,
    }),
  );
  await site.goto("https://shop.test/catalog");
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const items = site.locator("article");
  const color = (expected) =>
    site.waitForFunction(
      (expected) =>
        [...document.querySelectorAll("article")].every(
          (e) => getComputedStyle(e).backgroundColor === expected,
        ),
      expected,
    );
  async function build(prompt) {
    await panel.locator("#change").fill(prompt);
    await button("Generate preview").click();
  }
  try {
    await button("Select an element").click();
    await panel.getByText("Pick an element").waitFor();
    await site.locator("[data-cotools-picker]").waitFor({ state: "attached" });
    await site.keyboard.press("Escape");
    await button("Select an element").click();
    await site.locator("[data-cotools-picker]").waitFor({ state: "attached" });
    await items.first().click();
    await panel.getByLabel("Apply to").selectOption("similar");
    await build("unsafe");
    await panel.getByText(/invalid tool/).waitFor();
    await color("rgba(0, 0, 0, 0)");
    await build("Add dismiss buttons");
    await button("Save on this site").waitFor();
    await color("rgb(255, 238, 170)");
    if (process.env.COTOOLS_PREVIEW)
      await panel.screenshot({ path: process.env.COTOOLS_PREVIEW });
    await button("Undo and refine").click();
    await color("rgba(0, 0, 0, 0)");
    await build("Make the background green");
    await color("rgb(170, 255, 204)");
    // Check denial without requiring an interactive permissions prompt in CI.
    await panel.evaluate(() => {
      const original = chrome.permissions.request;
      chrome.permissions.request = async () => {
        chrome.permissions.request = original;
        return false;
      };
    });
    await button("Save on this site").click();
    await panel.getByText(/Access declined/).waitFor();
    assert.equal(
      await panel.evaluate(
        async () =>
          (await chrome.scripting.getRegisteredContentScripts()).length,
      ),
      0,
    );
    await button("Save on this site").click();
    await panel.getByText(/Saved on shop.test/).waitFor();
    await site.reload();
    await color("rgb(170, 255, 204)");
    for (let index = 0; index < 3; index++) {
      await items.nth(index).locator("cotools-control").click();
      await items.nth(index).waitFor({ state: "hidden" });
    }
    bridge(false);
    await panel.reload();
    await panel.getByRole("button", { name: "Reconnect" }).waitFor();
    await site.reload();
    await site.locator("body > cotools-control").waitFor();
    assert.equal(await site.locator("article:visible").count(), 1);
    await site.locator("body > cotools-control").click();
    assert.equal(await site.locator("article:visible").count(), 4);
    for (let index = 0; index < 3; index++)
      await items.nth(index).locator("cotools-control").click();
    await site.reload();
    await color("rgb(170, 255, 204)");
    assert.equal(await site.locator("article:visible").count(), 4);
    bridge(true);
    await button("Reconnect").click();
    await panel.locator(".ready").waitFor();
    await panel.getByTitle("Page tools").click();
    await site.evaluate(() => {
      const el = document.createElement("article");
      el.className = "private-class";
      el.textContent = "Added";
      document.querySelector("main").append(el);
    });
    await site.locator("article > cotools-control").nth(4).waitFor();
    await site.goto("https://other.test/catalog");
    await color("rgba(0, 0, 0, 0)");
    await site.goto("https://shop.test/second-page");
    await color("rgb(170, 255, 204)");
    await panel.getByTitle("Edit tool").click();
    await build("Make it yellow");
    await color("rgb(255, 238, 170)");
    await button("Discard changes").click();
    await color("rgb(170, 255, 204)");
    await panel.getByTitle("Edit tool").click();
    await build("Make it yellow");
    await color("rgb(255, 238, 170)");
    await button("Save on this site").click();
    await panel.getByText(/Saved on shop.test/).waitFor();
    await site.reload();
    await color("rgb(255, 238, 170)");
    assert.equal(await panel.getByTitle("Remove tool").count(), 1);
    await button("Select an element").click();
    await site.locator("[data-cotools-picker]").waitFor({ state: "attached" });
    await site.locator("h1").click();
    await build("Hide heading");
    await site.locator("h1").waitFor({ state: "hidden" });
    await panel.getByTitle("Back to chat").click();
    await site.locator("h1").waitFor();
    await color("rgb(255, 238, 170)");
    await panel.getByTitle("Page tools").click();
    await panel.getByTitle("Remove tool").click();
    await button("Delete app").click();
    await color("rgba(0, 0, 0, 0)");
    await site.reload();
    await color("rgba(0, 0, 0, 0)");
    assert.equal(await site.locator("cotools-control").count(), 0);
    console.log(
      "Page tools passed selection, validation, preview, undo, save, dismiss, restore, dynamic content, origin scoping and removal.",
    );
  } catch (error) {
    console.log(
      await panel.locator("body").innerText(),
      await site.locator("body").innerHTML(),
    );
    throw error;
  }
}
