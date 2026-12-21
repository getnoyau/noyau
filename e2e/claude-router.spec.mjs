// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
test.beforeEach(async ({ page }) => {
  await seedStorage(page);
});
test("OpenRouter account: key sent once, never shown, editable without retyping it", async ({ page }) => {
  await page.goto("/e2e/claude-router.html");
  await page.getByRole("button", { name: "Ajouter un compte à Claude" }).click();
  await page.getByRole("button", { name: "Ajouter OpenRouter ou une API compatible" }).click();
  const form = page.locator(".claude-router-form");
  await form.getByLabel("Nom du compte Claude").fill("Routeur");
  await expect(form.getByLabel("Adresse de l'API")).toHaveCount(0);
  await form.getByLabel("Fournisseur").selectOption("custom");
  await expect(form.getByLabel("Adresse de l'API")).toBeVisible();
  await form.getByLabel("Fournisseur").selectOption("openrouter");
  await form.getByLabel("Clé d'API").fill("sk-or-v1-secret-value");
  await expect(form.getByLabel("Clé d'API")).toHaveAttribute("type", "password");
  await form.getByLabel("Modèle (facultatif)").fill("anthropic/claude-sonnet-4.5");
  await form.getByRole("button", { name: "Ajouter", exact: true }).click();
  const row = page.locator(".engine-row", { hasText: "Routeur" });
  await expect(row.getByText("Clé enregistrée")).toBeVisible();
  await expect(row.getByText("OpenRouter · anthropic/claude-sonnet-4.5")).toBeVisible();
  await expect(row.getByRole("button", { name: "Reconnecter" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("sk-or-v1-secret-value");
  await row.getByRole("button", { name: "Fournisseur et clé" }).click();
  await expect(row.getByLabel("Clé d'API")).toHaveValue("");
  await row.getByLabel("Fournisseur").selectOption("custom");
  await expect(row.getByLabel("Clé d'API")).toHaveAttribute("placeholder", "Saisissez à nouveau la clé");
  await row.getByLabel("Fournisseur").selectOption("openrouter");
  await expect(row.getByLabel("Clé d'API")).not.toHaveAttribute("placeholder", "Saisissez à nouveau la clé");
  await row.getByLabel("Modèle (facultatif)").fill("");
  await row.getByRole("button", { name: "Enregistrer" }).click();
  await expect(row.getByText("OpenRouter · modèle par défaut")).toBeVisible();
  const calls = await page.evaluate(() => window.calls.filter(([method]) => method !== "GET"));
  expect(calls[0][2]).toEqual({ name: "Routeur", router: { preset: "openrouter", baseUrl: "", token: "sk-or-v1-secret-value", model: "anthropic/claude-sonnet-4.5" } });
  expect(calls[1][2].router.token).toBe("");
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/claude-router.png` : undefined, fullPage: true });
});
