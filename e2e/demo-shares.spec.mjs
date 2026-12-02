// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Démo : la page Partages montre ce qu'on reçoit et ce qu'on partage, jamais une page vide.
test.use({ serviceWorkers: "block", locale: "fr-FR" });
for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", { width: 390, height: 844 }]]) {
  test(`démo : partages remplis, ${label}`, async ({ page }) => {
    await page.addInitScript(() => { localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:lang", "fr"); });
    await page.setViewportSize(viewport);
    await page.goto("/?demo=1&view=shared");
    await expect(page.getByText("Courses", { exact: true })).toBeVisible();
    await expect(page.getByText("Voyage à Lisbonne")).toBeVisible();
    await page.screenshot({ path: `.data/e2e-results/demo-shares-${label}-avec.png` });
    await page.getByRole("tab", { name: /Par moi|Partagés par moi/ }).click();
    await expect(page.getByText("Plan de lancement Atlas")).toBeVisible();
    await page.screenshot({ path: `.data/e2e-results/demo-shares-${label}-par.png` });
    expect(await auditUi(page, { scope: ".nysw" })).toEqual([]);
  });
}
