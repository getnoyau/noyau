// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

const sizes = [[1280, 900], [390, 844]];
for (const theme of ["dark"]) test(`Noyau Connect admin: pair, online, cut, unpair (${theme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme });
  // Theme set before rendering: otherwise the audit measures colors mid-transition.
  await page.addInitScript((value) => { document.documentElement.dataset.theme = value === "light" ? "light" : "noyau"; }, theme);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height }); await page.goto("/e2e/noyau-home.html?view=panel");
    const panel = page.locator("#noyau-home");
    await expect(panel.getByRole("button", { name: "Appairer avec le code" })).toBeVisible();
    expect(await auditUi(page, { scope: "#noyau-home" })).toEqual([]);
    await panel.getByRole("button", { name: "Appairer avec le code" }).click();
    await expect(panel.getByLabel("Code d'appairage")).toHaveText("K7QM-4XPA");
    await expect(panel.getByText("3F9A-1C22-77B0-E4D1")).toBeVisible();
    await expect(panel.getByRole("img", { name: /relay\.getnoyau\.com\/pair\?code=K7QM-4XPA/ })).toBeVisible();
    expect(await auditUi(page, { scope: "#noyau-home" })).toEqual([]);
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    await page.evaluate(() => window.approvePairing());
    await expect(panel.getByRole("status")).toHaveText("Actif", { timeout: 8000 });
    await panel.locator(".nh-details summary").click();
    await expect(panel.getByText("https://n4k2p9q7r1.noyau-home.example")).toBeVisible();
    await expect(panel.getByRole("img", { name: /#nh-key=Q{43}/ })).toBeVisible();
    await expect(panel.locator('[title^="Via le navigateur, le relais peut techniquement lire le trafic"]')).toBeVisible();
    expect(await auditUi(page, { scope: "#noyau-home" })).toEqual([]);
    await panel.getByRole("button", { name: "Couper l'accès" }).click();
    await expect(panel.getByRole("status")).toHaveText("Coupé");
    await panel.getByRole("button", { name: "Désappairer" }).click();
    await panel.getByRole("button", { name: "Confirmer le désappairage" }).click();
    await expect(panel.getByRole("button", { name: "Appairer avec le code" })).toBeVisible();
  }
});
