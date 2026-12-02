// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Un projet sans planification, budget ni module n'affiche pas ces onglets ; on peut les ajouter puis les retirer.
for (const [name, viewport] of [["bureau", { width: 1280, height: 900 }], ["téléphone", { width: 390, height: 844 }]]) {
  test(`sections facultatives d'un projet (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => localStorage.setItem("noyau:demo", "1"));
    await page.goto("/?demo=1&view=projects");
    await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click();
    const tabs = page.locator(".pw-tabs");
    await expect(tabs).toBeVisible();
    for (const label of ["Planification", "Budget", "Modules"]) await expect(tabs.getByRole("button", { name: label, exact: true })).toHaveCount(0);
    await expect(page.locator(".pw-tiles")).not.toContainText("décision");
    await expect(page.locator(".pw-tiles")).not.toContainText("budget");

    await page.locator(".pw-tabs-organize").click();
    const editor = page.locator(".pw-layout-editor");
    await editor.getByRole("button", { name: "Afficher Planification" }).click();
    await expect(tabs.getByRole("button", { name: "Planification", exact: true })).toBeVisible();
    expect(await auditUi(page, { scope: ".pw-layout-editor" })).toEqual([]);
    await editor.getByRole("button", { name: "Terminé" }).click();
    await tabs.getByRole("button", { name: "Planification", exact: true }).click();
    await expect(page.locator(".pw-section-empty")).toContainText("Aucun tableau de suivi");
    // Barre d'onglets défilante au téléphone : l'onglet actif amené à l'écran décale son contenu volontairement.
    expect(await auditUi(page, { scope: ".pw-workspace", ignore: [".pw-tabs"] })).toEqual([]);
    await page.screenshot({ path: `.data/e2e-results/project-sections-${name}.png` });

    await page.locator(".pw-tabs-organize").click();
    await editor.getByRole("button", { name: "Masquer Planification" }).click();
    await expect(tabs.getByRole("button", { name: "Planification", exact: true })).toHaveCount(0);
  });
}
