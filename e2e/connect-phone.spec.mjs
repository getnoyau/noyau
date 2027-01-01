// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

for (const [width, theme] of [[1280, "noyau"]]) test(`A phone asks: the popup shows without opening the settings, and Allow signs it in (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 820 });
  await page.goto(`/e2e/connect-phone.html?theme=${theme}&vpn=1`);
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  await expect(page.getByTestId("connect-phone")).toContainText("Connecter un téléphone");
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);

  await page.getByRole("button", { name: "QR code" }).click();
  await expect(page.getByRole("img", { name: /QR code vers https:\/\/192\.168\.1\.8:4243\/\?pin=/ })).toBeVisible();
  await page.getByLabel("Adresse du QR code").selectOption("https://10.8.0.4:4243");
  await expect(page.getByRole("img", { name: /QR code vers https:\/\/10\.8\.0\.4:4243\/\?pin=/ })).toBeVisible();
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);

  await page.evaluate(() => window.phoneArrives());
  const dialog = page.getByRole("dialog", { name: "Autoriser ce téléphone ?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Pixel 9 Pro");
  await expect(dialog).toContainText("Il sera connecté au compte Sam");
  const field = dialog.getByLabel("Saisis les 3 derniers chiffres affichés sur le téléphone");
  await expect(field).toHaveAttribute("inputmode", "numeric");
  // Escape is not an answer.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width);
  if (width > 760) expect(Math.abs(box.x + box.width / 2 - width / 2) + Math.abs(box.y + box.height / 2 - 410)).toBeLessThan(4);
  await expect(field).toBeEnabled();
  await expect(field).toBeFocused();
  expect(await auditUi(page, { scope: ".phone-approval" })).toEqual([]);
  await page.screenshot({ path: shotPath(`phone-popup-${width}-${theme}.png`) });
  await page.keyboard.type("456");
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => [window.decisions, window.paired])).toEqual([[{ pairingId: "p1", approve: true, digits: "456" }], true]);
});

