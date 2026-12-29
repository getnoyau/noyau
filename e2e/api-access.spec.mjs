// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test("create a scoped token, copy it once, then revoke after confirmation", async ({ page, context }) => {
  await allowClipboard(context);
  await seedStorage(page);
  await page.goto("/e2e/api-access.html");
  await expect(page.getByText("Ancien script")).toBeVisible();
  await expect(page.getByText(/Expiré le/)).toBeVisible();

  await page.getByRole("button", { name: "Nouveau jeton" }).click();
  await page.getByRole("textbox", { name: "Client" }).fill("Claude Code du portable");
  await page.getByRole("radio", { name: /Lecture/ }).check();
  await page.getByRole("combobox", { name: "Validité" }).selectOption("30");
  // The token outlives the session: creating it asks who you are again.
  const create = page.getByRole("button", { name: "Créer le jeton" });
  await expect(create).toBeDisabled();
  await page.getByLabel("Confirme ton mot de passe").fill("secret-9");
  await create.click();

  expect((await page.evaluate(() => window.apiCalls)).at(-2).body).toEqual({ name: "Claude Code du portable", scope: "read", days: 30, password: "secret-9" });
  await expect(page.getByRole("status")).toContainText("ne pourra plus l'afficher");
  await page.getByRole("button", { name: "Copier le jeton" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^nyk_abcd1234abcd1234_x{43}$/);
  await expect(page.locator(".nya-snippets pre")).toContainText(`claude mcp add --transport http noyau ${new URL(page.url()).origin}/api/mcp`);

  await page.getByRole("button", { name: "J'ai copié le jeton" }).click();
  await expect(page.locator("body")).not.toContainText("nyk_abcd");
  await page.getByText("Brancher un client").click();
  await expect(page.locator(".nya-snippets pre")).toContainText("Bearer $NOYAU_TOKEN");

  const row = page.locator(".nya-token", { hasText: "Claude Code du portable" });
  await row.getByRole("button", { name: "Révoquer" }).click();
  await row.getByRole("button", { name: "Confirmer la révocation" }).click();
  await expect(page.getByText("Claude Code du portable")).toHaveCount(0);
});

test("mobile: the form fits a phone screen", async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  await seedStorage(page);
  await page.goto("/e2e/api-access.html");
  await page.getByRole("button", { name: "Nouveau jeton" }).click();
  await expect(page.getByRole("radio", { name: /Complet/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("copying says so when the browser refuses it, instead of doing nothing", async ({ page }) => {
  await seedStorage(page);
  // What a plain HTTP address on the local network gives: no clipboard API, and the legacy command refused.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    document.execCommand = () => false;
  });
  await page.goto("/e2e/api-access.html");
  await page.getByText("Brancher un client").click();
  const code = page.locator(".nya-snippets .nya-code");
  await code.getByRole("button", { name: "Copier", exact: true }).click();
  await expect(code.getByRole("button", { name: "Copie refusée", exact: true })).toBeVisible();
  await page.evaluate(() => { document.execCommand = () => true; });
  await code.getByRole("button").click();
  await expect(code.getByRole("button", { name: "Copié", exact: true })).toBeVisible();
});
