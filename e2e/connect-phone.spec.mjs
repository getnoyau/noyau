// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) test(`Réglages › Connecter un téléphone : fenêtre, code et autorisation (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 820 });
  await page.goto(`/e2e/connect-phone.html?theme=${theme}`);
  const row = page.getByTestId("connect-phone");
  await expect(row).toContainText("Connecter un téléphone");
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);

  await page.getByRole("button", { name: "QR code" }).click();
  await expect(page.getByRole("img", { name: /QR code vers https:\/\/192\.168\.1\.8:4243\/\?pin=/ })).toBeVisible();
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
  await page.getByRole("button", { name: "Masquer le QR" }).click();

  await page.getByRole("button", { name: "Connecter", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "En attente d'un téléphone" })).toBeVisible();
  await expect(page.getByLabel("Temps restant")).toHaveText(/^[12]:\d\d$/);
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);

  await page.evaluate(() => window.phoneArrives());
  const dialog = page.getByRole("dialog", { name: "Un téléphone veut se connecter" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("123 456");
  await expect(dialog).toContainText("Pixel 9 Pro");
  await expect(dialog).toContainText("Vérifie que le même code s'affiche sur le téléphone");
  const box = await dialog.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width);
  for (const name of ["Refuser", "Autoriser"]) expect((await dialog.getByRole("button", { name }).boundingBox()).height).toBeGreaterThanOrEqual(width < 760 ? 44 : 32);
  expect(await auditUi(page, { scope: ".nycp-modal" })).toEqual([]);
  await page.screenshot({ path: shotPath(`connect-phone-${width}-${theme}.png`) });

  await dialog.getByRole("button", { name: "Autoriser" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Pixel 9 Pro est connecté à ton compte.")).toBeVisible();
  expect(await page.evaluate(() => [window.decisions, window.paired])).toEqual([[{ pairingId: "p1", approve: true }], true]);
  await expect(page.getByRole("button", { name: "Connecter", exact: true })).toBeVisible();
});

test("Réglages › Connecter un téléphone: declining closes the request without connecting", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/e2e/connect-phone.html");
  await page.getByRole("button", { name: "Connecter", exact: true }).click();
  await page.evaluate(() => window.phoneArrives());
  await page.getByRole("dialog").getByRole("button", { name: "Refuser" }).click();
  await expect(page.getByText("Demande refusée.")).toBeVisible();
  expect(await page.evaluate(() => [window.decisions, window.paired ?? false])).toEqual([[{ pairingId: "p1", approve: false }], false]);
});

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) test(`Réglages › Connecter un téléphone : Noyau limité à cet ordinateur (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 820 });
  await page.goto(`/e2e/connect-phone.html?theme=${theme}&offlan=admin`);
  const notice = page.getByTestId("connect-phone-offlan");
  await expect(notice).toContainText("Noyau n'écoute que cet ordinateur");
  await expect(page.getByRole("button", { name: "Connecter", exact: true })).toHaveCount(0);
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
  await page.screenshot({ path: shotPath(`connect-phone-offlan-${width}-${theme}.png`) });
  await notice.getByRole("button", { name: "Ouvrir au réseau local" }).click();
  await expect(notice).toContainText("noyau service restart");
  expect(await page.evaluate(() => window.opened)).toEqual({ lan: true });
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
});

test("Réglages › Connecter un téléphone: a member is sent to an administrator", async ({ page }) => {
  await page.goto("/e2e/connect-phone.html?offlan=member");
  const notice = page.getByTestId("connect-phone-offlan");
  await expect(notice).toContainText("Demande à un administrateur d'ouvrir Noyau au réseau local.");
  await expect(notice.getByRole("button")).toHaveCount(0);
});
