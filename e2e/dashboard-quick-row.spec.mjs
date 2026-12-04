// SPDX-License-Identifier: AGPL-3.0-only
// Phone dashboard shortcut row: every icon sits on its button's vertical centre (the sync cloud used to ride high).
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedDemo } from "./helpers/storage.mjs";

for (const theme of ["noyau", "light"]) {
  test(`phone dashboard: row icons centered, ${theme}`, async ({ page }) => {
    await page.setViewportSize(PHONE_VIEWPORT);
    await seedDemo(page, { theme, tourSeen: true });
    await page.goto("/?demo=1");
    const row = page.locator(".mobile-home-quick");
    await expect(row.locator(".nys-button")).toBeVisible({ timeout: 20_000 });
    const offsets = await row.evaluate((nav) => [...nav.querySelectorAll("button")].map((button) => {
      const box = button.getBoundingClientRect(); const icon = button.querySelector("svg")?.getBoundingClientRect();
      return icon ? Math.abs(box.top + box.height / 2 - (icon.top + icon.height / 2)) : 0;
    }));
    expect(Math.max(...offsets)).toBeLessThanOrEqual(0.5);
    expect(await auditUi(page, { scope: ".mobile-home-quick" })).toEqual([]);
  });
}
