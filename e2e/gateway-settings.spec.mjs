// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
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

test("an admin tests an upstream, imports its models, opens the gateway and the help lists them", async ({ page }) => {
  await page.goto("/e2e/gateway-settings.html?admin=1");
  await page.getByRole("tab", { name: "Fournisseurs" }).click();
  await page.getByRole("button", { name: "Ajouter un fournisseur" }).click();
  await page.getByRole("textbox", { name: "Nom du fournisseur" }).fill("Atlas");
  await page.getByRole("combobox", { name: "Type" }).selectOption("openai");
  await page.getByRole("textbox", { name: "Adresse", exact: true }).fill("http://bad.example/v1");
  await page.getByRole("button", { name: "Tester la connexion" }).click();
  await expect(page.getByRole("status")).toContainText("Connexion refusée");
  await page.getByRole("textbox", { name: "Adresse", exact: true }).fill("http://10.0.0.5:8000/v1");
  await page.getByLabel("Clé API amont").fill("sk-orbit-upstream");
  await page.getByRole("textbox", { name: "Préfixe des modèles" }).fill("atlas");
  await page.getByRole("button", { name: "Tester la connexion" }).click();
  await expect(page.getByRole("status")).toContainText("2 modèles");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  const provider = page.getByRole("article", { name: "Atlas" });
  await expect(provider).toContainText("atlas/qwen");
  await expect(provider).toContainText("Clé enregistrée");
  await expect(page.locator("body")).not.toContainText("sk-orbit-upstream");
  await provider.getByRole("button", { name: "Modifier" }).click();
  const key = page.getByLabel("Clé API amont");
  await expect(key).not.toHaveAttribute("placeholder", "Saisissez à nouveau la clé");
  await page.getByRole("textbox", { name: "Adresse", exact: true }).fill("http://10.0.0.6:8000/v1");
  await expect(key).toHaveAttribute("placeholder", "Saisissez à nouveau la clé");
  await page.getByRole("button", { name: "Annuler" }).click();

  await page.getByRole("tab", { name: "Règles et limites" }).click();
  await page.getByRole("checkbox", { name: "Activer la passerelle" }).check();
  expect((await page.evaluate(() => window.apiCalls)).filter((call) => call.url === "/api/gateway/admin/policy").at(-1).body.enabled).toBe(true);
  await page.getByRole("combobox", { name: "Compte à régler" }).selectOption("orbit");
  await page.getByRole("button", { name: "Ajouter une exception" }).click();
  await expect(page.locator(".nyg-override")).toContainText("Orbit");

  await page.getByRole("tab", { name: "Brancher un outil" }).click();
  await expect(page.locator(".nyg-model-list")).toContainText("atlas/qwen");
  await expect(page.locator(".nya-snippets pre")).toContainText('"atlas/qwen"');
});

test("the type of a provider is shown in words, never as the key of its translation", async ({ page }) => {
  await page.goto("/e2e/gateway-settings.html?admin=1");
  await page.getByRole("tab", { name: "Fournisseurs" }).click();
  await page.getByRole("button", { name: "Ajouter un fournisseur" }).click();
  await page.getByRole("textbox", { name: "Nom du fournisseur" }).fill("Atlas");
  await page.getByRole("combobox", { name: "Type" }).selectOption("openai");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  const provider = page.getByRole("article", { name: "Atlas" });
  await expect(provider.getByText("API compatible OpenAI", { exact: true })).toBeVisible();
  await expect(provider).not.toContainText("api.");
});

test("phone width: every tab fits without horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/e2e/gateway-settings.html?admin=1");
  for (const tab of ["Mes clés", "Usage", "Brancher un outil", "Fournisseurs", "Règles et limites"]) {
    await page.getByRole("tab", { name: tab }).click();
    await waitForAnimations(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), tab).toBeLessThanOrEqual(390);
  }
});
