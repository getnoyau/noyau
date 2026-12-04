// SPDX-License-Identifier: AGPL-3.0-only
// The eco sleep control shows a moon (asleep: a sun to wake up), not a settings cog.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";

for (const theme of ["noyau", "light"]) {
  test(`eco sleep: moon icon, ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seedDemo(page, { theme, tourSeen: true });
    await page.goto("/?demo=1");
    const toggle = page.locator(".system-power__toggle");
    await expect(toggle).toBeVisible({ timeout: 20_000 });
    await expect(toggle.locator(".system-power__icon svg path")).toHaveCount(2);
    await page.locator(".system-controls").screenshot({ path: test.info().outputPath(`eco-${theme}.png`) });
    expect(await auditUi(page, { scope: ".system-controls" })).toEqual([]);
  });
}
