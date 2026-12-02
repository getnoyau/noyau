// SPDX-License-Identifier: AGPL-3.0-only
// Full-height loaders: opening an agent shows the Noyau logo in the middle of the free area, not stuck to the top.
import { test, expect } from "@playwright/test";
import { mockApi } from "./shell-fixtures.mjs";
import { auditUi } from "./ui-audit.mjs";

const hold = (ms) => async (route) => { await new Promise((resolve) => setTimeout(resolve, ms)); await route.continue(); };

// Distance between the centre of the logo and its label, and the centre of the area the loader is given (header excluded).
const offCentre = (page, selector) => page.evaluate((target) => {
  const loading = document.querySelector(target);
  if (!loading) return { delta: Infinity, height: 0 };
  const parts = [...loading.children].map((child) => child.getBoundingClientRect()).filter((box) => box.height > 0);
  const top = Math.min(...parts.map((box) => box.top));
  const bottom = Math.max(...parts.map((box) => box.bottom));
  const area = loading.getBoundingClientRect();
  const visibleBottom = Math.min(area.bottom, innerHeight);
  return { delta: Math.abs((top + bottom) / 2 - (area.top + visibleBottom) / 2), height: visibleBottom - area.top };
}, selector);

for (const width of [390, 1280]) {
  test(`chargement d'un agent : logo centré verticalement, ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
    await mockApi(page);
    // The agent view module arrives late, as on a slow phone link.
    await page.route(/\/src\/agent-conversation\.jsx/, hold(20000));
    await page.goto("/?session=noyau-claude-agents");
    const loading = page.locator("main > .ny-loading .ny-loader");
    await expect(loading).toBeVisible({ timeout: 15000 });
    // The shell shows the home view for a moment before it selects the agent: measure once that has settled.
    await page.waitForTimeout(1500);
    await expect(loading).toBeVisible();
    await expect.poll(async () => (await offCentre(page, "main > .ny-loading")).delta, { timeout: 5000 }).toBeLessThan(12);
    const { delta, height } = await offCentre(page, "main > .ny-loading");
    expect(height).toBeGreaterThan(400);
    expect(delta).toBeLessThan(12);
    expect(await auditUi(page, { scope: "main > .ny-loading" })).toEqual([]);
  });

  test(`chargement d'une conversation : logo centré verticalement, ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
    await mockApi(page);
    await page.route(/\/api\/sessions\/[^/]+\/conversation/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 20000));
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ available: true, messages: [], total: 0 }) });
    });
    await page.goto("/?session=noyau-claude-agents");
    await expect(page.locator(".ny-loading.is-overlay .ny-loader").first()).toBeVisible({ timeout: 15000 });
    await expect.poll(async () => (await offCentre(page, ".ny-loading.is-overlay")).delta, { timeout: 5000 }).toBeLessThan(12);
    const { delta, height } = await offCentre(page, ".ny-loading.is-overlay");
    expect(height).toBeGreaterThan(300);
    expect(delta).toBeLessThan(12);
  });
}
