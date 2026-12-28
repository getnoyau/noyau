// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";
test.use({ locale: "en-US" });
test.beforeEach(async ({ page }) => { await seedStorage(page, { lang: "en" }); });

// Pins show in the switcher bar as soon as the conversation publishes them, without overflowing it.
for (const theme of ["noyau", "light"]) for (const [width, chips] of [[1280, 3], [760, 2], [430, 0], [402, 0], [390, 0]]) {
  test(`pinned bar (${theme}, ${width}px)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 600 });
    await page.goto(`/e2e/pinned-strip.html?theme=${theme}`);
    const button = page.locator(".terminal-pins-btn");
    await expect(button).toBeVisible();
    await expect(page.locator(".terminal-pin-chip")).toHaveCount(0);

    await page.evaluate(() => window.publishPins(5));
    await expect(button).toContainText("5");
    await expect(page.locator(".terminal-pin-chip")).toHaveCount(chips);
    const fits = await page.locator(".terminal-switcher-row").evaluate((row) => {
      const box = row.getBoundingClientRect();
      return [...row.querySelectorAll(".terminal-pin-chip, .terminal-pins-btn")].every((el) => { const r = el.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 1; });
    });
    expect(fits).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (chips) {
      await page.locator(".terminal-pin-chip-jump").first().click();
      expect(await page.evaluate(() => window.jumps)).toEqual(["pin-0"]);
      await expect(page.getByTestId("revealed")).toHaveText("1");
    }
    expect(await auditUi(page, { scope: ".terminal-switcher-row" })).toEqual([]);
    await page.locator(".terminal-switcher-row").screenshot({ path: info.outputPath(`pins-${theme}-${width}.png`) });

    await button.click();
    const popover = page.getByRole("dialog");
    await expect(popover.locator(".terminal-pins-list li")).toHaveCount(5);
    await popover.getByRole("button", { name: "Unpin message" }).nth(1).click();
    expect(await page.evaluate(() => window.removals)).toEqual(["pin-1"]);
    await page.screenshot({ path: info.outputPath(`pins-open-${theme}-${width}.png`) });
  });
}
