// SPDX-License-Identifier: AGPL-3.0-only
// Engine logos replace engine names in the sidebar rows and mark each quota row on the home page.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`logos des moteurs : ${label}, ${theme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value); sessionStorage.setItem("noyau:demo-tour-seen", "1"); }, theme);
      await page.goto("/?demo=1");
      const quotas = page.locator("[data-tour=quotas]:visible").first();
      await expect(quotas).toBeVisible({ timeout: 15000 });
      await expect(quotas.locator("svg.ny-engine-logo").first()).toBeVisible();
      for (const svg of await quotas.locator("svg.ny-engine-logo").all()) expect((await svg.boundingBox()).width).toBeGreaterThanOrEqual(12);
      await quotas.screenshot({ path: `.data/e2e-results/shots/quota-logos-${label}-${theme}.png` });
      expect(await auditUi(page, { scope: label === "bureau" ? ".quota-metric" : ".mobile-home-section[data-tour=quotas]" })).toEqual([]);
      if (label === "bureau") {
        const row = page.locator(".ny-sidebar .ny-thread-engine svg").first();
        await expect(row).toBeVisible();
        await page.locator(".ny-sidebar").screenshot({ path: `.data/e2e-results/shots/sidebar-logos-${theme}.png` });
        expect(await auditUi(page, { scope: ".ny-sidebar .ny-lane" })).toEqual([]);
      }
    });
  }
}
