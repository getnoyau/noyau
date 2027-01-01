// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

const SECRET = "glpat-never-shown-again-123";
const open = async (page, query, { width = 1280, lang = "fr" } = {}) => {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await seedStorage(page, { lang });
  await page.goto(`/e2e/git-accounts.html?${query}`);
};

test("settings: connect GitLab with a token that is never shown again, then disconnect", async ({ page }) => {
  await open(page, "view=settings");
  await expect(page.getByText("@camille-demo")).toBeVisible();
  await expect(page.getByText("••••ab12")).toBeVisible();

  await page.getByRole("button", { name: "Connecter un compte" }).click();
  await page.getByRole("radio", { name: /GitLab/ }).click();
  await page.getByRole("textbox", { name: /Adresse du serveur GitLab/ }).fill("https://gitlab.example.com");
  await expect(page.getByText(/Les adresses du réseau local sont refusées/)).toBeVisible();
  const token = page.getByLabel(/Jeton d'accès/);
  await expect(token).toHaveAttribute("type", "password");
  await token.fill("glpat-wrong-token-000");
  await page.getByRole("button", { name: "Vérifier et enregistrer" }).click();
  await expect(page.getByRole("alert")).toContainText("Jeton refusé");

  await token.fill(SECRET);
  await page.getByRole("button", { name: "Vérifier et enregistrer" }).click();
  await expect(page.getByRole("status")).toContainText("Compte GitLab connecté : tanuki.");
  const sent = (await page.evaluate(() => window.calls)).filter((call) => call.method === "POST").at(-1).body;
  expect(sent).toEqual({ provider: "gitlab", baseUrl: "https://gitlab.example.com", token: SECRET });
  // The form is gone and nothing in the page (DOM or inputs) still holds the token.
  expect(await page.evaluate((secret) => document.body.innerHTML.includes(secret) || [...document.querySelectorAll("input")].some((input) => input.value === secret), SECRET)).toBe(false);
  const row = page.locator(".gac-account", { hasText: "@tanuki" });
  await expect(row).toContainText("gitlab.example.com");

  await row.getByRole("button", { name: "Déconnecter" }).click();
  await row.getByRole("button", { name: "Confirmer la déconnexion" }).click();
  await expect(page.getByText("@tanuki")).toHaveCount(0);
});
