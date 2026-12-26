// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

// Firefox and Safari cancel a page's downloads as soon as it is left: that is not an outdated version to reload.
const TARGET = "/leaving-target";
const CASES = [
  { name: "a view", path: "/?demo=1&view=todos", chunk: /\/views\/todos-view\.jsx/ },
  { name: "a conversation", path: "/?demo=1&session=demo-atlas-checkout", chunk: /\/views\/terminal-view\.jsx/ },
];

const ERROR_SCREENS = ".view-error, .view-load-error, .ny-boundary-rescue";
const SLOW_ANSWER_MS = 1200;

// A download that only ends when cancelled: by the browser in Firefox and Safari, by the test in Chromium.
function holdDownload(page, chunk) {
  let held;
  const started = new Promise((resolve) => { page.route(chunk, (route) => { held = route; resolve(); }); });
  return { started, cancel: () => held.abort().catch(() => {}) };
}

test.use({ serviceWorkers: "block" });

for (const { name, path, chunk } of CASES) {
  test(`leaving while ${name} still downloads opens the page asked for`, async ({ page, browserName }) => {
    await seedStorage(page, { lang: "en", demo: true });
    // The download never ends by itself.
    await page.route(chunk, () => {});
    const cancelled = page.waitForEvent("requestfailed", (request) => chunk.test(request.url()));
    // Chromium cancels it only once the next page is there: nothing to wait for.
    if (browserName === "chromium") cancelled.catch(() => {});
    await page.route(`**${TARGET}`, async (route) => {
      if (browserName !== "chromium") await cancelled;
      await route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Next</title><h1>Next page</h1>" });
    });
    const started = page.waitForRequest(chunk);
    await page.goto(path);
    await started;
    // "commit": Firefox sometimes never reports the end of a load that follows a cancelled one.
    await page.goto(TARGET, { waitUntil: "commit" });
    await expect(page.getByRole("heading", { name: "Next page" })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${TARGET}$`));
  });
  test(`leaving while ${name} still downloads shows no error before a slow page answers`, async ({ page }) => {
    await seedStorage(page, { lang: "en", demo: true });
    // Same origin: the next page reads what this one showed.
    await page.addInitScript((selector) => {
      new MutationObserver(() => { const error = document.querySelector(selector); if (error) sessionStorage.setItem("shown-error", error.innerText); }).observe(document, { subtree: true, childList: true });
    }, ERROR_SCREENS);
    const download = holdDownload(page, chunk);
    await page.route(`**${TARGET}`, async (route) => {
      await download.cancel();
      await new Promise((resolve) => setTimeout(resolve, SLOW_ANSWER_MS));
      await route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Next</title><h1>Next page</h1>" });
    });
    await page.goto(path);
    await download.started;
    await page.goto(TARGET, { waitUntil: "commit" });
    await expect(page.getByRole("heading", { name: "Next page" })).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("shown-error"))).toBeNull();
  });

  test(`${name} shows its error with a retry when the page asked for never comes`, async ({ page }) => {
    await seedStorage(page, { lang: "en", demo: true });
    const download = holdDownload(page, chunk);
    // 204: the browser stays on the page.
    await page.route(`**${TARGET}`, async (route) => { await download.cancel(); await route.fulfill({ status: 204 }); });
    await page.goto(path);
    await download.started;
    await page.evaluate((url) => { location.href = url; }, TARGET);
    const error = page.locator(ERROR_SCREENS);
    await expect(error.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: 10_000 });
    await expect(page).not.toHaveURL(new RegExp(TARGET));
  });
}
