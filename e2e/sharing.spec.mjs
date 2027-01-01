// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.beforeEach(async ({ page }) => {
  await seedStorage(page);
});

test("shared by me: remove a person in two steps", async ({ page }) => {
  await page.goto("/e2e/sharing.html");
  await page.getByRole("tab", { name: /Par moi/ }).click();
  await page.getByRole("button", { name: "Retirer Kim de Voyage" }).click();
  await page.getByRole("button", { name: "Confirmer le retrait de Kim" }).click();
  await expect(page.getByRole("button", { name: "Retirer Kim de Voyage" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retirer Sam de Voyage" })).toBeVisible();
  await page.getByRole("button", { name: "Retirer Tout le monde de Orbit / Maquettes" }).click();
  await page.getByRole("button", { name: "Confirmer le retrait de Tout le monde" }).click();
  await expect(page.getByRole("region", { name: "Dossiers de Fichiers" })).toHaveCount(0);
  const calls = await page.evaluate(() => window.__calls.filter((call) => call.method === "DELETE").map((call) => call.body.userId));
  expect(calls).toEqual(["kim", "*"]);
});

test("share dialog: specific people, rights, disabled accounts excluded", async ({ page }) => {
  await page.goto("/e2e/sharing.html");
  await page.locator("#open-dialog").click();
  const dialog = page.getByRole("dialog", { name: "Partager « Voyage »" });
  await expect(dialog.getByRole("radio", { name: /Personnes précises/ })).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByText("Lou")).toHaveCount(0);
  await expect(dialog.getByText("Alex")).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: "Kim" }).check();
  await dialog.getByRole("radiogroup", { name: "Droits de Kim" }).getByRole("radio", { name: "Modification" }).click();
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(dialog).toHaveCount(0);
  const put = await page.evaluate(() => window.__calls.find((call) => call.method === "PUT").body);
  expect(put).toEqual({ sharing: { mode: "users", users: [{ id: "sam", access: "write" }, { id: "kim", access: "write" }] } });
  await page.locator("#open-dialog").click();
  await page.getByRole("radio", { name: /Tous les utilisateurs/ }).click();
  await page.getByRole("radiogroup", { name: "Droits de tous les utilisateurs" }).getByRole("radio", { name: "Lecture" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

