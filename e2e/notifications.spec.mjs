// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { PHONE_VIEWPORT, WIDE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

const calls = (page) => page.evaluate(() => window.apiCalls);
const item = (page, title) => page.locator(".nyn-item", { has: page.locator(".nyn-item-top b", { hasText: title }) });

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { remove: ["noyau:notes-mode"] });
  await page.setViewportSize(WIDE_VIEWPORT);
});

test("inbox puts what needs you first, once per agent, and opening an entry clears it", async ({ page }) => {
  await page.goto("/e2e/notes.html");
  const bell = page.getByRole("button", { name: "Boîte de réception : 3 vous attendent" });
  await expect(bell).toBeVisible();
  await bell.click();
  const panel = page.getByRole("dialog", { name: "Boîte de réception" });
  const sections = panel.locator(".nyc-section");
  await expect(sections).toHaveText(["Vous attend", "RécentEffacer"]);
  const rows = panel.locator(".nyc-item");
  // Nova's live question, then the two reminders; below, Atlas's finished turn and the read reminder.
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toContainText("Nova");
  await expect(rows.nth(0)).toContainText("Vous pose une question");
  const atlas = rows.filter({ hasText: "Orbit · Atlas" });
  await expect(atlas).toHaveCount(1);
  await expect(atlas).toContainText("Terminé");
  await expect(panel.getByText("Je déploie maintenant ?")).toHaveCount(1);
  await expect(panel.getByText("Recevoir les rappels sur cet appareil")).toBeVisible();
  expect(await auditUi(page, { scope: ".nyc-panel" })).toEqual([]);
  await panel.getByRole("button", { name: /Compte rendu du 24 novembre/ }).click();
  await expect(panel).toBeHidden();
  expect(await page.evaluate(() => window.navigations)).toEqual([{ note: "n-2" }]);
  await expect(page.getByRole("textbox", { name: "Titre" })).toHaveValue("Compte rendu du 24 novembre");
  await expect(page.getByRole("button", { name: "Boîte de réception : 2 vous attendent" })).toBeVisible();
  expect((await calls(page)).some((call) => call.url === "/api/notifications/feed/ntf-1" && call.method === "DELETE")).toBe(true);
  await page.getByRole("button", { name: /Boîte de réception/ }).click();
  await page.getByRole("dialog", { name: "Boîte de réception" }).getByRole("button", { name: /Nova/ }).click();
  expect(await page.evaluate(() => window.navigations)).toContainEqual({ session: "s-nova" });
});

test("clear recent, remove a stale ask, Escape closes", async ({ page }) => {
  await page.goto("/e2e/notes.html");
  await page.getByRole("button", { name: /Boîte de réception : 3/ }).click();
  const panel = page.getByRole("dialog", { name: "Boîte de réception" });
  await panel.getByRole("button", { name: "Effacer" }).click();
  await expect(panel.locator(".nyc-section")).toHaveText(["Vous attend"]);
  await expect(panel.locator(".nyc-item")).toHaveCount(3);
  await panel.locator(".nyc-item").first().hover();
  await panel.locator(".nyc-item").first().getByRole("button", { name: "Retirer" }).click();
  await expect(panel.locator(".nyc-item")).toHaveCount(2);
  await expect(panel.getByText("Nova")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page.getByRole("button", { name: "Boîte de réception : 2 vous attendent" })).toBeFocused();
});

test("schedule a reminder on a note, see it in the list and in upcoming", async ({ page }) => {
  await page.goto("/e2e/notes.html");
  await item(page, "Idées en vrac").click();
  await page.getByRole("button", { name: "Ajouter un rappel" }).click();
  const dialog = page.getByRole("dialog", { name: "Rappel" });
  await expect(dialog.getByText("Idées en vrac")).toBeVisible();
  await dialog.getByRole("button", { name: /Demain matin/ }).click();
  await dialog.getByRole("combobox", { name: "Répéter" }).selectOption("weekly");
  await dialog.getByRole("button", { name: "Programmer" }).click();
  await expect(dialog.locator(".nyc-remind-list li")).toHaveCount(1);
  await expect(dialog.locator(".nyc-remind-list li")).toContainText("Chaque semaine");
  const post = (await calls(page)).find((call) => call.url === "/api/reminders" && call.method === "POST");
  expect(post.body).toMatchObject({ target: { kind: "note", id: "n-3" }, repeat: "weekly" });
  expect(new Date(post.body.at).getHours()).toBe(9);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /^Rappel : demain/ })).toBeVisible();
  await expect(item(page, "Idées en vrac").locator(".nyn-item-remind")).toContainText("demain");
  await page.getByRole("button", { name: /Boîte de réception/ }).click();
  await page.getByRole("tab", { name: "Rappels à venir" }).click();
  const panel = page.getByRole("dialog", { name: "Boîte de réception" });
  await expect(panel.locator(".nyc-item")).toHaveCount(2);
  await expect(panel.locator(".nyc-item").first()).toContainText("Idées en vrac");
  await expect(panel.locator(".nyc-item").nth(1)).toContainText("Jours ouvrés");
  await panel.locator(".nyc-item").nth(1).getByRole("button", { name: "Supprimer le rappel" }).click();
  await expect(panel.locator(".nyc-item")).toHaveCount(1);
});

test("push invite enables notifications; a fired reminder shows a toast only without push", async ({ page }) => {
  await page.goto("/e2e/notes.html");
  await expect(page.getByRole("button", { name: /Boîte de réception : 3/ })).toBeVisible();
  await page.evaluate(() => window.fireReminder());
  const toast = page.locator(".nyx-card");
  await expect(toast).toContainText("Plan de lancement Atlas");
  await expect(toast).toHaveAttribute("data-event", "reminder");
  // Entry animation only: the timer bar runs for seconds and would stall the wait.
  await page.locator(".nyx-stack").evaluate((node) => Promise.all(node.getAnimations().filter((animation) => animation.effect?.target === node).map((animation) => animation.finished)));
  expect(await auditUi(page, { scope: ".nyx-region" })).toEqual([]);
  await toast.getByRole("button", { name: "Ouvrir" }).click();
  await expect(toast).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Titre" })).toHaveValue("Plan de lancement Atlas");
  await page.getByRole("button", { name: /Boîte de réception/ }).click();
  await page.getByRole("button", { name: "Activer" }).click();
  expect(await page.evaluate(() => window.pushEnabled)).toBe(true);
  await expect(page.getByText("Recevoir les rappels sur cet appareil")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.fireReminder());
  await expect(page.getByRole("button", { name: /Boîte de réception : 4/ })).toBeVisible();
  await expect(toast).toHaveCount(0);
});

test("phone: bell opens a bottom sheet and the reminder picker is a sheet", async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  await page.goto("/e2e/notes.html");
  await page.getByRole("button", { name: /Boîte de réception : 3/ }).click();
  const sheet = page.locator(".nyc-panel.nyc-sheet");
  await expect(sheet).toBeVisible();
  await sheet.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)));
  const box = await sheet.boundingBox();
  expect(Math.round(box.width)).toBe(390);
  expect(Math.round(box.y + box.height)).toBe(844);
  await sheet.getByRole("button", { name: "Fermer" }).click();
  await expect(sheet).toBeHidden();
  await item(page, "Idées en vrac").click();
  // On phone, the reminder is stored in the editor's « ••• » menu.
  await page.getByRole("button", { name: "Plus d'actions" }).click();
  await page.getByRole("menuitem", { name: "Ajouter un rappel" }).click();
  await expect(page.locator(".nyc-remind-panel.nyc-sheet")).toBeVisible();
});
