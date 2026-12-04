// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
test.beforeEach(async ({ page }) => {
  await seedStorage(page);
});
test("MCP sign-in: a pasted callback address is sent for this agent, a foreign one is refused", async ({ page }) => {
  await page.goto("/e2e/mcp-sign-in.html");
  const card = page.locator(".mcp-sign-in");
  const finish = card.getByRole("button", { name: "Terminer la connexion" });
  await expect(finish).toBeDisabled();
  await card.getByLabel("Adresse de retour").fill("https://example.com/cb?code=x");
  await finish.click();
  await expect(card.getByRole("status")).toContainText("adresse de retour locale");
  await card.getByLabel("Adresse de retour").fill("http://localhost:49152/callback?code=abc");
  await finish.click();
  await expect(card.getByRole("status")).toHaveText("Connexion transmise à l'agent.");
  await expect(card.getByLabel("Adresse de retour")).toHaveValue("");
  expect(await page.evaluate(() => window.calls.at(-1))).toEqual(["/api/sessions/noyau-1/mcp-oauth", { url: "http://localhost:49152/callback?code=abc" }]);
});
