// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

const calls = (page) => page.evaluate(() => window.apiCalls);
const item = (page, title) => page.locator(".nyn-item", { has: page.locator(".nyn-item-top b", { hasText: title }) });

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { remove: ["noyau:notes-mode"] });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/notes.html");
  await expect(item(page, "Plan de lancement Atlas")).toBeVisible();
});

test("create a note, autosave with version guard, render Markdown with task list", async ({ page }) => {
  await page.keyboard.press("n");
  await page.getByRole("textbox", { name: "Titre" }).fill("Courses du week-end");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Case à cocher" }).click();
  await page.keyboard.type("Pain");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Café");
  await page.locator(".nyn-rich-doc ul[data-type=taskList] input[type=checkbox]").nth(1).check();
  await expect(page.locator(".nyn-save")).toHaveText("Enregistré");
  const patch = (await calls(page)).filter((call) => call.method === "PATCH").at(-1);
  expect(patch.body).toMatchObject({ body: "- [ ] Pain\n- [x] Café" });
  expect(typeof patch.body.baseUpdatedAt).toBe("number");
  await page.getByRole("tab", { name: "Aperçu" }).click();
  await expect(page.locator(".nyn-markdown input[type=checkbox]")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /Courses du week-end/ })).toBeVisible();
});

test("share a note with a specific person", async ({ page }) => {
  await item(page, "Idées en vrac").click();
  await page.getByRole("button", { name: "Partager la note" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /Personnes précises/ }).click();
  await dialog.getByRole("checkbox", { name: "Sam" }).check();
  await dialog.getByRole("radiogroup", { name: "Droits de Sam" }).getByRole("radio", { name: "Modification" }).click();
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(dialog).toHaveCount(0);
  const sent = (await calls(page)).filter((call) => call.method === "PATCH").at(-1).body;
  expect(sent.sharing).toEqual({ mode: "users", users: [{ id: "p-sam", access: "write" }] });
});

test("a read-only shared notebook cannot be edited", async ({ page }) => {
  await page.locator(".nyn-rail").getByRole("button", { name: /Veille/ }).click();
  await expect(page.getByRole("button", { name: "Nouvelle note" })).toHaveCount(0);
  await item(page, "Lectures de la semaine").click();
  await expect(page.getByRole("status")).toHaveText("Lecture seule");
  await expect(page.getByRole("textbox", { name: "Titre" })).toHaveAttribute("readonly", "");
  await expect(page.getByRole("button", { name: "Mettre à la corbeille" })).toHaveCount(0);
});

test("a concurrent edit shows the conflict banner and can take their version", async ({ page }) => {
  await item(page, "Compte rendu du 24").click();
  await page.evaluate(() => { window.conflictOnce = true; });
  await page.getByRole("textbox", { name: "Contenu" }).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Ajout.");
  await expect(page.getByRole("alert")).toContainText("Léa a modifié cette note");
  await page.getByRole("button", { name: "Prendre la leur" }).click();
  await expect(page.getByRole("textbox", { name: "Contenu" })).toHaveText("Version de Léa : la bêta est repoussée à mardi.");
});

test("trash and restore, search with tag filter", async ({ page }) => {
  await item(page, "Idées en vrac").click();
  await page.getByRole("button", { name: "Mettre à la corbeille" }).click();
  await expect(item(page, "Idées en vrac")).toHaveCount(0);
  await page.locator(".nyn-rail").getByRole("button", { name: /Corbeille/ }).click();
  await item(page, "Idées en vrac").click();
  await page.getByRole("button", { name: "Restaurer" }).click();
  await expect(page.locator(".nyn-save")).toHaveText("Enregistré");
  await page.getByRole("button", { name: "#réunion" }).click();
  await expect(page.locator(".nyn-item")).toHaveCount(1);
  await page.keyboard.press("/");
  await page.keyboard.type("bêta");
  await expect(page.locator(".nyn-item")).toHaveCount(1);
});

