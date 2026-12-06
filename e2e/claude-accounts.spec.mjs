// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

// The sign-in happens in a window with buttons: never a command to copy into a terminal.
async function signInThroughModal(page, name) {
  const dialog = page.getByRole("dialog", { name: `Connexion à Claude · ${name}` });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Ouvrir la page de connexion" })).toHaveAttribute("href", "https://example.com/sign-in");
  await expect(dialog.getByText("ABCD-1234")).toBeVisible();
  await expect(dialog).not.toContainText(/terminal|commande/i);
  expect(await auditUi(page, { scope: ".sign-in-modal" })).toEqual([]);
  await dialog.getByRole("textbox", { name: "Code de connexion" }).fill("BAD-CODE");
  await dialog.getByRole("button", { name: "Valider" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("textbox", { name: "Code de connexion" }).fill("GOOD-CODE");
  await dialog.getByRole("button", { name: "Valider" }).click();
  await expect(dialog.getByRole("status")).toContainText("est connecté");
  await dialog.getByRole("button", { name: "Fermer" }).first().click();
  await expect(dialog).toHaveCount(0);
}

test("mobile: add a Claude account and sign in from a window, no terminal", async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  await seedStorage(page);
  await page.goto("/e2e/claude-accounts.html");
  await expect(page.getByText("Comptes Claude supplémentaires")).toBeVisible();
  await page.getByRole("textbox", { name: "Nom du compte Claude" }).fill("Deuxième compte");
  await page.getByRole("button", { name: "Ajouter un compte" }).click();
  await signInThroughModal(page, "Deuxième compte");
  await expect(page.getByRole("button", { name: "Copier la commande" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reconnecter" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("used account: Reconnect opens the sign-in window", async ({ page }) => {
  await seedStorage(page);
  await page.goto("/e2e/claude-accounts.html?duplicate");
  await expect(page.getByText("Reconnexion nécessaire", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reconnecter" }).click();
  await signInThroughModal(page, "Compte existant");
  await expect(page.getByText("Compte existant", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.logins.map(([method, engine, account]) => `${method} ${engine} ${account}`))).toContain("POST claude existing");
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
