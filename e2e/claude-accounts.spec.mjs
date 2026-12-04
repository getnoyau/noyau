// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test("mobile: add a Claude account and explain manual switching", async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  await seedStorage(page);
  await page.goto("/e2e/claude-accounts.html");
  await expect(page.getByText("Comptes Claude supplémentaires")).toBeVisible();
  await page.getByRole("textbox", { name: "Nom du compte Claude" }).fill("Deuxième compte");
  await page.getByRole("button", { name: "Ajouter un compte" }).click();
  await expect(page.getByText("Deuxième compte")).toBeVisible();
  await expect(page.getByText("Connexion à terminer")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copier la commande" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});


test("used account: reconnection offered without deletion", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await seedStorage(page);
  await page.goto("/e2e/claude-accounts.html?duplicate");
  await expect(page.getByText("Reconnexion nécessaire", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reconnecter" }).click();
  await expect(page.getByRole("status")).toContainText("Commande copiée");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("claude auth login --claudeai");
  await expect(page.getByText("Compte existant", { exact: true })).toBeVisible();
});


test("reconnection detected automatically in settings", async ({ page }) => {
  await page.clock.install();
  await seedStorage(page);
  await page.goto("/e2e/claude-accounts.html?duplicate");
  await expect(page.getByText("Reconnexion nécessaire", { exact: true })).toBeVisible();
  await page.evaluate(() => window.finishTestReconnection());
  await page.clock.fastForward(10000);
  await expect(page.getByText("Reconnexion nécessaire", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Connecté", { exact: true })).toBeVisible();
});
