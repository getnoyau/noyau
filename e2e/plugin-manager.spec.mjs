// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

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
