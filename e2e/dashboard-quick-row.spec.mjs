// SPDX-License-Identifier: AGPL-3.0-only
// Phone dashboard shortcut row: every icon sits on its button's vertical centre (the sync cloud used to ride high).
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

for (const theme of ["noyau", "light"]) {
  test(`tableau de bord téléphone : icônes de la rangée centrées, ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:demo-theme", value); sessionStorage.setItem("noyau:demo-tour-seen", "1"); }, theme);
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
