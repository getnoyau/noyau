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

test("bell shows unread count, opens the target and marks it read", async ({ page }) => {
  await page.goto("/e2e/notes.html");
  const bell = page.getByRole("button", { name: "Notifications : 2 non lues" });
  await expect(bell).toBeVisible();
  await bell.click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await expect(panel.locator(".nyc-item-unread")).toHaveCount(2);
  await expect(panel.getByText("Recevoir les rappels sur cet appareil")).toBeVisible();
  await panel.getByRole("button", { name: /Compte rendu du 24 novembre/ }).click();
  await expect(panel).toBeHidden();
  expect(await page.evaluate(() => window.navigations)).toEqual([{ note: "n-2" }]);
  await expect(page.getByRole("textbox", { name: "Titre" })).toHaveValue("Compte rendu du 24 novembre");
  await expect(page.getByRole("button", { name: "Notifications : 1 non lues" })).toBeVisible();
  const read = (await calls(page)).find((call) => call.url === "/api/notifications/feed/read");
  expect(read.body).toEqual({ ids: ["ntf-1"] });
});

test("mark all read, dismiss, clear read and Escape closes", async ({ page }) => {
  await page.goto("/e2e/notes.html");
  await page.getByRole("button", { name: /Notifications : 2/ }).click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await panel.getByRole("button", { name: "Tout marquer comme lu" }).click();
  await expect(panel.locator(".nyc-item-unread")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
  await panel.locator(".nyc-item").first().hover();
  await panel.locator(".nyc-item").first().getByRole("button", { name: "Retirer" }).click();
  await expect(panel.locator(".nyc-item")).toHaveCount(2);
  // Pinned under the list, not at the end of its scroll.
  await expect(panel.locator(".nyc-foot .nyc-clear")).toBeVisible();
  await expect(panel.locator(".nyc-list .nyc-clear")).toHaveCount(0);
  await panel.getByRole("button", { name: "Retirer les notifications lues" }).click();
  await expect(panel.getByText("Rien de neuf.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeFocused();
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
  await page.getByRole("button", { name: /Notifications/ }).click();
  await page.getByRole("tab", { name: "Rappels à venir" }).click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await expect(panel.locator(".nyc-item")).toHaveCount(2);
  await expect(panel.locator(".nyc-item").first()).toContainText("Idées en vrac");
  await expect(panel.locator(".nyc-item").nth(1)).toContainText("Jours ouvrés");
  await panel.locator(".nyc-item").nth(1).getByRole("button", { name: "Supprimer le rappel" }).click();
  await expect(panel.locator(".nyc-item")).toHaveCount(1);
});

test("push invite enables notifications; a fired reminder shows a toast only without push", async ({ page }) => {
  await page.goto("/e2e/notes.html");
  await expect(page.getByRole("button", { name: /Notifications : 2/ })).toBeVisible();
  await page.evaluate(() => window.fireReminder());
  const toast = page.locator(".nyc-toast");
  await expect(toast).toContainText("Plan de lancement Atlas");
  await expect(toast).toHaveClass(/tone-reminder/);
  // Entry animation only: the timer bar runs for seconds and would stall the wait.
  await toast.evaluate((node) => Promise.all(node.getAnimations().filter((animation) => animation.effect?.target === node).map((animation) => animation.finished)));
  expect(await auditUi(page, { scope: ".nyc-toast" })).toEqual([]);
  await toast.getByRole("button", { name: "Ouvrir" }).click();
  await expect(toast).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Titre" })).toHaveValue("Plan de lancement Atlas");
  await page.getByRole("button", { name: /Notifications/ }).click();
  await page.getByRole("button", { name: "Activer" }).click();
  expect(await page.evaluate(() => window.pushEnabled)).toBe(true);
  await expect(page.getByText("Recevoir les rappels sur cet appareil")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.fireReminder());
  await expect(page.getByRole("button", { name: /Notifications : 3/ })).toBeVisible();
  await expect(toast).toHaveCount(0);
});

test("a toast with nothing beyond its name holds on two lines, action beside it", async ({ page }) => {
  await page.goto("/e2e/notes.html");
  await expect(page.getByRole("button", { name: /Notifications : 2/ })).toBeVisible();
  await page.evaluate(() => window.fireAgentDone());
  const toast = page.locator(".nyc-toast");
  await expect(toast).toHaveClass(/is-compact/);
  await toast.evaluate((node) => Promise.all(node.getAnimations().filter((animation) => animation.effect?.target === node).map((animation) => animation.finished)));
  const box = await toast.boundingBox();
  const title = await toast.locator(".nyc-toast-title").boundingBox();
  const action = await toast.getByRole("button", { name: "Ouvrir" }).boundingBox();
  expect(box.height).toBeLessThan(76);
  expect(action.x).toBeGreaterThan(title.x + title.width - 1);
  expect(await auditUi(page, { scope: ".nyc-toast" })).toEqual([]);
});

test("phone: bell opens a bottom sheet and the reminder picker is a sheet", async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  await page.goto("/e2e/notes.html");
  await page.getByRole("button", { name: /Notifications : 2/ }).click();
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
