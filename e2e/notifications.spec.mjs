// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { WIDE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

const calls = (page) => page.evaluate(() => window.apiCalls);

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
