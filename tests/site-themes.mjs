import assert from "node:assert/strict";

async function timeline(context) {
  const site = await context.newPage();
  site.setDefaultTimeout(5000);
  // Intercept the entire document locally. No X account or live traffic is involved.
  await site.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><body>
    <style>header::before{content:"";background-color:white}</style>
    <div><a href="/home" aria-label="X"><svg width="25" height="25"></svg></a>
    <nav><a href="/i/grok">Grok</a><a href="/i/premium_sign_up">Premium</a></nav></div>
    <main><div><header><div role="tablist"><button role="tab"><span>Following</span></button></div></header><article class="private-class">SECRET_POST</article></div></main>
    <aside><section><a href="/i/premium_sign_up">Subscribe</a></section><section>Trends</section></aside>
    <button id="post" onclick="this.textContent='Posted'">Post</button>
    <footer>Footer</footer></body>`,
    }),
  );
  await site.goto("https://x.com/home");
  return site;
}
export async function siteThemes(context, panel, restart, connect) {
  let site = await timeline(context);
  const url = panel.url();
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const color = (expected) =>
    site.waitForFunction(
      (expected) =>
        getComputedStyle(document.querySelector("header")).backgroundColor ===
        expected,
      expected,
    );
  const blue = "rgb(170, 221, 255)",
    dark = "rgb(51, 85, 119)",
    original = "rgba(0, 0, 0, 0)";
  async function build(message) {
    await panel.locator("#change").fill(message);
    await button("Generate preview").click();
    await button("Save on this site").waitFor();
  }
  async function save() {
    await button("Save on this site").click();
    await panel.getByText(/Saved on x.com/).waitFor();
  }
  try {
    await panel.getByTitle("Back to chat").click();
    await button("Build").click();
    const input = panel.getByLabel("Message", { exact: true });
    await input.fill("Give Twitter a retro theme with a bird icon");
    await input.press("Enter");
    await color(blue);
    await panel.getByLabel("Change summary").waitFor();
    assert.match(
      await panel.getByLabel("Change summary").innerText(),
      /bird icon/,
    );
    assert.doesNotMatch(
      await panel.locator("body").innerText(),
      /background-color|\{"|font-family|<style>/,
    );
    await panel.getByLabel("Refine preview").fill("Wait for cancellation");
    await button("Update preview").click();
    await button("Stop generating").waitFor();
    await color(blue);
    await button("Stop generating").click();
    await color(blue);
    await panel.getByLabel("Refine preview").fill("Only style inputs");
    await button("Update preview").click();
    await panel.getByText(/No matching components/).waitFor();
    await color(blue);
    assert.equal(
      await panel.getByLabel("App name").inputValue(),
      "Twitter Retro",
    );
    await panel.getByLabel("Refine preview").fill("Make the header darker");
    await button("Update preview").click();
    await color(dark);
    assert.equal(
      await site
        .locator("header span")
        .evaluate((el) => getComputedStyle(el).color),
      "rgb(255, 255, 255)",
    );
    assert.equal(
      await panel.getByLabel("Change summary").innerText(),
      "Updated colors for header.",
    );
    await button("Discard changes").click();
    await color(original);
    assert.equal(await panel.getByRole("log").count(), 0);
    await button("Design a site theme").click();
    await button("Preview Twitter Retro").click();
    await color(blue);
    assert.equal(
      await site
        .locator("header")
        .evaluate((el) => getComputedStyle(el, "::before").backgroundColor),
      blue,
    );
    assert.equal(
      await site
        .locator("main")
        .evaluate((el) => getComputedStyle(el).maxWidth),
      "640px",
    );
    assert.equal(await site.locator("aside section:visible").count(), 1);
    assert.equal(await site.getByText("Trends").isVisible(), true);
    assert.equal(await site.locator("a[aria-label=X] svg:visible").count(), 0);
    assert.equal(await panel.getByText(/Not found on this page/).count(), 0);
    await color(blue);
    await button("Discard changes").click();
    await color(original);
    await button("Design a site theme").click();
    await build(
      "Give Twitter its 2012 look with a bird, light blue header, classic font, rounded buttons and hide Grok and Premium.",
    );
    await color(blue);
    assert.equal(
      await panel.getByLabel("App name").inputValue(),
      "Twitter Retro",
    );
    assert.equal(await site.locator("nav a:visible").count(), 0);
    assert.equal(await site.locator("a[aria-label=X] svg:visible").count(), 0);
    assert.match(
      await site
        .locator("a[aria-label=X]")
        .evaluate((el) => getComputedStyle(el, "::before").clipPath),
      /polygon/,
    );
    assert.equal(
      await site
        .locator("#post")
        .evaluate((el) => getComputedStyle(el).borderRadius),
      "20px",
    );
    assert.match(
      await site
        .locator("article")
        .evaluate((el) => getComputedStyle(el).fontFamily),
      /Arial/,
    );
    if (process.env.COTOOLS_THEME)
      await panel.screenshot({ path: process.env.COTOOLS_THEME });
    await save();
    context = await restart();
    site = await timeline(context);
    await color(blue);
    await site.evaluate(() => {
      history.pushState({}, "", "/profile");
      document.querySelector("article").outerHTML =
        '<div role="feed"><article>New post</article></div>';
      history.back();
    });
    assert.equal(
      await site
        .locator("article")
        .evaluate((el) => getComputedStyle(el).backgroundColor),
      "rgb(255, 238, 221)",
    );
    await site.locator("#post").click();
    await site.getByText("Posted").waitFor();
    await site.goto("https://other.test/");
    await color(original);
    assert.equal(await site.locator("nav a:visible").count(), 2);
    await site.goto("https://x.com/home");
    await color(blue);
    connect();
    panel = await context.newPage();
    panel.setDefaultTimeout(6000);
    await panel.goto(url);
    await panel.locator(".ready").waitFor();
    await site.bringToFront();
    await panel.getByTitle("Page tools").click();
    await panel.getByTitle("Edit tool").click();
    await build("Make the header darker");
    await color(dark);
    await button("Discard changes").click();
    await color(blue);
    await panel.getByTitle("Edit tool").click();
    await build("Make the header darker");
    await save();
    await site.reload();
    await color(dark);
    assert.equal(await panel.getByRole("switch").count(), 1);
    await button("Versions").click();
    await button("Restore v1").click();
    await color(blue);
    await button("Versions").click();
    await button("Restore v2").click();
    await color(dark);
    await button("Select an element").click();
    await site.locator("[data-cotools-picker]").waitFor({ state: "attached" });
    await site.locator("footer").click();
    await build("Hide heading");
    await save();
    const toggle = panel.getByRole("switch", { name: "Twitter Retro" });
    await toggle.click();
    await color(original);
    await site.locator("footer").waitFor({ state: "hidden" });
    assert.equal(await site.locator("a[aria-label=X] svg:visible").count(), 1);
    await site.reload();
    await site.locator("footer").waitFor({ state: "hidden" });
    await color(original);
    await toggle.click();
    await color(dark);
    await panel.waitForFunction(
      () =>
        document.querySelector(
          '[role="switch"][aria-label="Twitter Retro"]:enabled',
        ) !== null,
    );
    if (process.env.COTOOLS_APPS)
      await panel.screenshot({ path: process.env.COTOOLS_APPS });
    // Test hosts have mandatory permissions. Emulate Chrome removing an optional grant.
    await panel.evaluate(() => {
      chrome.permissions.remove = async () => true;
    });
    await button("Revoke access").click();
    await button("Revoke site access").click();
    await color(original);
    await site.locator("footer").waitFor();
    await panel.waitForFunction(
      async () =>
        !(await chrome.scripting.getRegisteredContentScripts()).length,
    );
    await site.reload();
    await color(original);
    await toggle.click();
    await color(dark);
    await site.locator("footer").waitFor();
    await panel.getByTitle("Back to chat").click();
    await panel.getByLabel("AI provider").selectOption("codex");
    await panel.locator(".ready").waitFor();
    await button("Design a site theme").click();
    await build("Green header");
    await color("rgb(17, 204, 68)");
    await button("Discard changes").click();
    await color(dark);
    console.log(
      "Twitter Retro passed preview, offline browser restart, SPA navigation, revision, rollback, app isolation and site revocation.",
    );
  } catch (error) {
    console.error(await panel.locator("body").innerText());
    throw error;
  }
}
