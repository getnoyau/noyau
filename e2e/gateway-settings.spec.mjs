// SPDX-License-Identifier: AGPL-3.0-only
import { allowClipboard } from "./helpers/clipboard.mjs";
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page, context }) => {
  await allowClipboard(context);
  await seedStorage(page);
});

test("a user creates a ny_ key shown once, with ready-to-paste configs, then revokes it", async ({ page }) => {
  await page.goto("/e2e/gateway-settings.html");
  await expect(page.getByText("Ancien script")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Fournisseurs" })).toHaveCount(0);
  await page.getByRole("button", { name: "Nouvelle clé" }).click();
  await page.getByRole("textbox", { name: "Nom" }).fill("OpenCode du portable");
  await page.getByRole("combobox", { name: "Validité" }).selectOption("30");
  await page.getByRole("button", { name: "Créer la clé" }).click();
  expect((await page.evaluate(() => window.apiCalls)).find((call) => call.method === "POST").body).toEqual({ name: "OpenCode du portable", days: 30 });
  await expect(page.getByRole("status")).toContainText("ne pourra plus l'afficher");
  await page.getByRole("button", { name: "Copier la clé" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^ny_f00df00df00df00d_k{43}$/);
  await page.getByRole("button", { name: "J'ai copié la clé" }).click();
  await expect(page.locator("body")).not.toContainText("ny_f00df00df00df00d_k");

  await page.getByRole("tab", { name: "Brancher un outil" }).click();
  const snippet = page.locator(".nya-snippets pre");
  await expect(snippet).toContainText('"npm": "@ai-sdk/openai-compatible"');
  await expect(snippet).toContainText('"baseURL": "https://noyau.example/v1"');
  await expect(snippet).toContainText('"apiKey": "{env:NOYAU_API_KEY}"');
  for (const [tab, text] of [["Continue", "apiBase: https://noyau.example/v1"], ["Cline", "OpenAI Compatible"], ["Aider", "aider --model openai/"], ["curl", "https://noyau.example/v1/chat/completions"]]) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    await expect(snippet).toContainText(text);
  }

  await page.getByRole("tab", { name: "Mes clés" }).click();
  const row = page.locator(".nya-token", { hasText: "OpenCode du portable" });
  await row.getByRole("button", { name: "Révoquer" }).click();
  await row.getByRole("button", { name: "Confirmer la révocation" }).click();
  await expect(page.getByText("OpenCode du portable")).toHaveCount(0);

  await page.getByRole("tab", { name: "Usage" }).click();
  await expect(page.locator(".nyg-stats")).toContainText("900");
  await expect(page.locator(".nyg-table").first()).toContainText("atlas/qwen");
  await expect(page.locator(".nyg-stats")).toContainText("Coût équivalent API");
  await expect(page.locator(".nyg-stats .nyg-estimate")).toHaveAttribute("title", "Contient des estimations : tarif inconnu pour atlas/qwen");
  await expect(page.locator(".nyg-table").first().locator(".nyg-estimate")).toContainText("≈");
});
