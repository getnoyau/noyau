// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.removeItem("noyau:usage-period"); });
  await page.goto("/e2e/usage.html");
  await expect(page.getByRole("dialog", { name: "Coûts, jetons et limites" })).toBeVisible();
  await expect(page.getByRole("row", { name: /claude-opus-5-5/ })).toBeVisible();
});

test("cost view: public prices, estimated model, custom price and reset", async ({ page }) => {
  const gpt = page.getByRole("row", { name: /gpt-5\.5/ });
  // Sans tarif connu : estimation marquée « ≈ », base visible et en infobulle, jamais « sans prix ».
  await expect(gpt.locator(".nyu-estimate")).toContainText("≈");
  await expect(gpt.locator(".nyu-estimate")).toHaveAttribute("title", "Estimation : tarif médian OpenAI");
  await expect(gpt).toContainText("Estimation : tarif médian OpenAI");
  await expect(page.locator("body")).not.toContainText("sans prix");
  await expect(page.getByRole("row", { name: /Non ventilé/ })).toContainText("4,2 M neufs");
  await expect(page.locator(".nyu-kpis")).toContainText("Modèles au prix estimé2");
  await expect(page.locator(".nyu-kpis strong").first()).toContainText("≈");
  await expect(page.locator(".nyu-kpis")).toContainText("estimés");

  await gpt.getByRole("button", { name: "Régler le prix de gpt-5.5" }).click();
  await page.getByRole("textbox", { name: "En entrée" }).fill("1,25");
  await page.getByRole("textbox", { name: "En sortie" }).fill("10");
  await page.getByRole("textbox", { name: "Écriture cache" }).fill("0");
  await page.getByRole("textbox", { name: "Lecture cache" }).fill("0,125");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  const put = (await page.evaluate(() => window.apiCalls)).find((call) => call.method === "PUT");
  expect(put).toMatchObject({ url: "/api/usage/prices/gpt-5.5", body: { input: 1.25, output: 10, cacheWrite: 0, cacheRead: 0.125 } });
  // 6,3 M × 1,25 + 0,9 M × 10 + 58 M × 0,125 = 24,125 $
  await expect(gpt).toContainText("24,13");
  await expect(gpt).toContainText("prix personnalisé");
  await expect(gpt.locator(".nyu-estimate")).toHaveCount(0);

  await gpt.getByRole("button", { name: "Régler le prix de gpt-5.5" }).click();
  await page.getByRole("button", { name: "Revenir au prix public" }).click();
  await expect(gpt.locator(".nyu-estimate")).toContainText("≈");
});

test("map an estimated model onto a priced one", async ({ page }) => {
  await expect(page.getByRole("row", { name: /antigravity/ })).toContainText("Estimation : tarif médian des modèles connus");
  await page.getByRole("row", { name: /antigravity/ }).getByRole("button", { name: "Régler le prix de antigravity" }).click();
  await page.getByRole("radio", { name: "Compter comme un autre modèle" }).click();
  await page.getByRole("combobox", { name: "Modèle cible" }).fill("claude-sonnet-5-5");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("row", { name: /regroupe antigravity/ })).toBeVisible();
  expect((await page.evaluate(() => window.apiCalls)).find((call) => call.method === "PUT").body).toEqual({ mapTo: "claude-sonnet-5-5" });
});

test("keyboard: T, L, C switch views, Ctrl+Shift+4 picks 90 days, Escape closes", async ({ page }) => {
  await page.keyboard.press("t");
  await expect(page.getByRole("tab", { name: "Jetons" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".nyu-kpis")).toContainText("Lecture cache");
  await page.keyboard.press("Control+Shift+Digit4");
  await expect(page.getByRole("button", { name: "90 j" })).toHaveAttribute("aria-pressed", "true");
  expect((await page.evaluate(() => window.apiCalls)).at(-1).url).toBe("/api/usage?period=90d");
  await page.keyboard.press("l");
  await expect(page.getByRole("meter", { name: "Claude 1 · Principal, 5 h" })).toHaveAttribute("aria-valuenow", "12");
  await expect(page.getByText("Renouvellement à vérifier")).toBeVisible();
  await page.keyboard.press("c");
  await expect(page.getByRole("tab", { name: "Coût" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => window.closeCount)).toBe(1);
});
