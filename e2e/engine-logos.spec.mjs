// SPDX-License-Identifier: AGPL-3.0-only
// Engine logos replace engine names in the sidebar rows and mark each quota row on the home page.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", PHONE_VIEWPORT]]) {
  for (const theme of ["noyau", "light"]) {
    test(`engine logos: ${label}, ${theme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await seedStorage(page, { theme, demoTheme: theme, tourSeen: true });
      await page.goto("/?demo=1");
      const quotas = page.locator("[data-tour=quotas]:visible").first();
      await expect(quotas).toBeVisible({ timeout: 15000 });
      await expect(quotas.locator("svg.ny-engine-logo").first()).toBeVisible();
      for (const svg of await quotas.locator("svg.ny-engine-logo").all()) expect((await svg.boundingBox()).width).toBeGreaterThanOrEqual(12);
      await quotas.screenshot({ path: shotPath(`quota-logos-${label}-${theme}.png`) });
      expect(await auditUi(page, { scope: label === "bureau" ? ".quota-metric" : ".mobile-home-section[data-tour=quotas]" })).toEqual([]);
      if (label === "bureau") {
        const row = page.locator(".ny-sidebar .ny-thread-engine svg").first();
        await expect(row).toBeVisible();
        await page.locator(".ny-sidebar").screenshot({ path: shotPath(`sidebar-logos-${theme}.png`) });
        expect(await auditUi(page, { scope: ".ny-sidebar .ny-lane" })).toEqual([]);
      }
    });
  }
}
