// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr")); });

test("gestionnaire de plugins : activer, restreindre, désinstaller, réinstaller avec permissions", async ({ page }) => {
  await page.goto("/e2e/plugin-manager.html");
  const manager = page.getByTestId("plugin-manager");
  const nav = page.getByTestId("nav");
  await expect(manager).toContainText("1 actifs sur 3");
  await expect(nav.getByRole("link")).toHaveText(["Calendrier"]);
  await expect(manager.locator("[data-plugin]").first().getByText("Intégré")).toBeVisible();

  const budget = manager.locator('[data-plugin="noyau-budget"]');
  await budget.locator("summary").click();
  await expect(budget).toContainText("Accéder à api.enablebanking.com");
  await budget.getByRole("switch", { name: "Activer Budget" }).click();
  await expect(nav.getByRole("link")).toHaveText(["Calendrier", "Budget"]);
  await expect(manager).toContainText("2 actifs sur 3");

  await budget.getByRole("button", { name: "Disponibilité de Budget" }).click();
  await page.getByRole("option", { name: "Administrateurs" }).click();
  expect((await page.evaluate(() => window.apiCalls)).filter((call) => call.method === "PATCH").at(-1)).toEqual({ url: "/api/plugins/noyau-budget", method: "PATCH", body: { availability: "admins" } });
  await expect(budget).toContainText("Seuls les administrateurs le voient.");

  const calendar = manager.locator('[data-plugin="noyau-calendar"]');
  await calendar.locator("summary").click();
  await calendar.getByRole("button", { name: "Désinstaller" }).click();
  await calendar.getByRole("button", { name: "Confirmer la désinstallation" }).click();
  await expect(calendar.locator("summary")).toContainText("Désinstallé");
  await expect(nav.getByRole("link")).toHaveText(["Budget"]);

  await calendar.getByRole("button", { name: "Réinstaller" }).click();
  await expect(calendar).toContainText("Lire les tâches");
  const install = calendar.getByRole("button", { name: "Installer" });
  await expect(install).toBeDisabled();
  await calendar.getByLabel("J'accorde ces permissions").check();
  await install.click();
  await expect(calendar.locator("summary")).toContainText("Activé");
  await expect(nav.getByRole("link")).toHaveText(["Calendrier", "Budget"]);
  expect((await page.evaluate(() => window.apiCalls)).find((call) => call.url.endsWith("/install")).body).toEqual({ acceptedPermissions: ["todos:read", "projects:read"] });
});

test("gestionnaire de plugins : couper l'IA d'un plugin sans le désinstaller", async ({ page }) => {
  await page.goto("/e2e/plugin-manager.html");
  const groceries = page.getByTestId("plugin-manager").locator('[data-plugin="noyau-groceries"]');
  await groceries.locator("summary").click();
  const ai = groceries.getByRole("switch", { name: "IA pour Courses" });
  await expect(ai).toHaveAttribute("aria-checked", "true");
  await ai.click();
  await expect(ai).toHaveAttribute("aria-checked", "false");
  await expect(groceries).toContainText("Coupée : le plugin reste installé");
  expect((await page.evaluate(() => window.apiCalls)).filter((call) => call.method === "PATCH").at(-1)).toEqual({ url: "/api/plugins/noyau-groceries", method: "PATCH", body: { ai: false } });
  await expect(groceries.locator("summary")).not.toContainText("Désinstallé");
});

for (const theme of ["noyau", "light"]) {
  for (const width of [1280, 390]) {
    test(`gestionnaire de plugins : audit de la fiche avec IA, ${theme} ${width}px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
      await page.goto(`/e2e/plugin-manager.html?theme=${theme}`);
      const groceries = page.getByTestId("plugin-manager").locator('[data-plugin="noyau-groceries"]');
      await groceries.locator("summary").click();
      await expect(groceries.getByRole("switch", { name: "IA pour Courses" })).toBeVisible();
      expect(await auditUi(page, { scope: '[data-plugin="noyau-groceries"]' })).toEqual([]);
      await page.screenshot({ path: info.outputPath(`plugin-ai-${theme}-${width}.png`), fullPage: true });
    });
  }
}
