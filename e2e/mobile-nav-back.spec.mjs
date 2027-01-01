// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Allow the opened view to register its history entry.
const HISTORY_ENTRY_WAIT_MS = 250;

// Phone back (browser back, Android button and iOS edge swipe share the back stack): what Espace opens returns to Espace.
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function start(page) {
  await page.addInitScript(() => {
    localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true })); sessionStorage.setItem("noyau:demo-tour-seen", "1");
  });
  await page.goto("/?demo=1");
  await expect(page.locator(".ny-pill-bar")).toBeVisible();
}

async function openSpace(page) {
  await page.locator('.ny-pill-bar [data-tab="space"]').click();
  await expect(page.locator(".ny-space")).toBeVisible();
}

// Left Espace for a view, a sheet or a window.
const left = (page) => page.evaluate(() => !document.querySelector(".ny-space") || Boolean(document.querySelector('[role="dialog"]')));

test("back from each Space tile: Space comes back", async ({ page }) => {
  await start(page);
  await openSpace(page);
  const tiles = await page.locator(".ny-space [data-tile]").evaluateAll((items) => items.map((item) => item.dataset.tile));
  expect(tiles.length).toBeGreaterThan(5);
  for (const id of tiles) {
    await page.locator(`.ny-space [data-tile="${id}"]`).click();
    await expect.poll(() => left(page), { message: id }).toBe(true);
    await page.waitForTimeout(HISTORY_ENTRY_WAIT_MS);
    await page.evaluate(() => history.back());
    await expect(page.locator(".ny-space"), id).toBeVisible();
    await expect(page.locator('[role="dialog"]'), id).toHaveCount(0);
  }
  // Second back leaves Espace for the page under it, never the settings.
  await page.evaluate(() => history.back());
  await expect(page.locator(".ny-space")).toHaveCount(0);
  await expect(page.locator(".settings-page")).toHaveCount(0);
});
