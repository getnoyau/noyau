// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => { await seedStorage(page); });
test("Codex accounts: add one, sign it in from a window, move an agent onto a signed-in account", async ({ page }) => {
  await page.goto("/e2e/codex-accounts.html");
  const settings = page.locator(".codex-accounts-settings");
  await expect(settings.getByText("5 h : 72 % restant")).toBeVisible();
  await expect(settings.getByText("Connecté", { exact: true })).toBeVisible();
  await expect(settings.getByText("ChatGPT", { exact: true })).toBeVisible();
  await settings.getByRole("button", { name: "Ajouter un compte à Codex" }).click();
  await settings.getByLabel("Nom du compte Codex").fill("Travail");
  await settings.getByRole("button", { name: "Ajouter un compte", exact: true }).click();
  const row = settings.locator(".engine-row", { hasText: "Travail" });
  await expect(row.getByText("Connexion à terminer")).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "Connexion à Codex · Travail" });
  await expect(dialog.getByText("ABCD-1234")).toBeVisible();
  await expect(dialog).not.toContainText(/terminal|commande/i);
  await dialog.getByRole("textbox", { name: "Code de connexion" }).fill("GOOD-CODE");
  await dialog.getByRole("button", { name: "Valider" }).click();
  await expect(dialog.getByRole("status")).toContainText("est connecté");
  await dialog.getByRole("button", { name: "Fermer" }).first().click();
  expect(await page.evaluate(() => window.copied)).toBeUndefined();
  await expect(settings.getByRole("button", { name: "Copier la commande" })).toHaveCount(0);
  const picker = page.locator(".codex-account-picker");
  const select = picker.getByLabel("Compte Codex");
  await expect(select.locator("option", { hasText: "Ancien" })).toBeDisabled();
  await expect(picker.getByRole("button", { name: "Changer de compte" })).toBeDisabled();
  await select.selectOption("codex-aaaaaaaaaaaaaaaaaaaaaaaa");
  await picker.getByRole("button", { name: "Changer de compte" }).click();
  await expect(picker.getByText("Agent relancé sur ce compte.")).toBeVisible();
  await expect(picker.getByRole("button", { name: "Changer de compte" })).toBeDisabled();
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/codex-accounts.png` : undefined, fullPage: true });
});
