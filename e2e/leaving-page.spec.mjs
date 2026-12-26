// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

// Firefox and Safari cancel a page's downloads as soon as it is left: that is not an outdated version to reload.
const TARGET = "/leaving-target";
const CASES = [
  { name: "a view", path: "/?demo=1&view=todos", chunk: /\/views\/todos-view\.jsx/ },
  { name: "a conversation", path: "/?demo=1&session=demo-atlas-checkout", chunk: /\/views\/terminal-view\.jsx/ },
];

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
}
