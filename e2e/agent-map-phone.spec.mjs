// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Carte au téléphone : feuille ouverte (liste puis fiche) et repliée, sombre et clair.
// Le texte SVG de la carte est ignoré : l'audit mesure sa boîte avant le zoom de la vue.
test.use({ serviceWorkers: "block" });
for (const theme of ["noyau", "light"]) {
  test(`carte au téléphone, thème ${theme}`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("noyau:demo", "1"));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/?demo=1&view=map&project=atlas&theme=${theme}`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const list = page.locator(".amap-panel.amap-list");
    await expect(list.locator(".amap-item").first()).toBeVisible();
    await page.waitForTimeout(800);
    const audit = () => auditUi(page, { scope: ".amap", ignore: ["svg"] });
    expect(await audit(), "liste ouverte").toEqual([]);
    expect((await list.locator(".amap-close").boundingBox()).height).toBeGreaterThanOrEqual(44);

    await list.locator(".amap-item").filter({ hasText: "File d'envoi" }).click();
    const sheet = page.locator(".amap-panel:not(.amap-list)");
    await expect(sheet.locator(".amap-back")).toBeVisible();
    await page.waitForTimeout(500);
    expect(await audit(), "fiche ouverte").toEqual([]);
    // Les boutons de zoom restent au-dessus de la feuille, jamais recouverts.
    const zoom = await page.locator(".amap-zoom").boundingBox();
    expect(zoom.y + zoom.height).toBeLessThanOrEqual((await sheet.boundingBox()).y);

    await sheet.locator(".amap-close").click();
    await expect(page.locator(".amap-panel-tab")).toBeVisible();
    expect(await audit(), "feuille repliée").toEqual([]);
  });
}
