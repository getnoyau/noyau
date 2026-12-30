// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) test(`A phone asks: the popup shows without opening the settings, and Allow signs it in (${width}px, ${theme})`, async ({ page }) => {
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

test("A phone asks: Not my phone refuses it", async ({ page }) => {
  await page.goto("/e2e/connect-phone.html");
  await expect(page.getByTestId("connect-phone")).toBeVisible();
  await page.evaluate(() => window.phoneArrives());
  await page.getByRole("dialog").getByRole("button", { name: "Ce n'est pas mon téléphone" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(await page.evaluate(() => [window.decisions, window.paired ?? false])).toEqual([[{ pairingId: "p1", approve: false }], false]);
});

test("A wrong entry says how to go on, and the panel can let phones ask again", async ({ page }) => {
  await page.goto("/e2e/connect-phone.html");
  await expect(page.getByTestId("connect-phone")).toBeVisible();
  await page.evaluate(() => window.phoneArrives());
  const field = page.getByLabel("Saisis les 3 derniers chiffres affichés sur le téléphone");
  await expect(field).toBeEnabled();
  await field.pressSequentially("999");
  await expect(page.getByRole("dialog", { name: "Demande refusée" })).toContainText("Connecter un téléphone");
  await page.getByRole("dialog").getByRole("button", { name: "Fermer" }).last().click();
  await page.getByRole("button", { name: "Accepter les demandes" }).click({ timeout: 8000 });
  await expect(page.getByRole("button", { name: "Accepter les demandes" })).toHaveCount(0);
});

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) test(`Settings › Connect a phone: Noyau limited to this computer (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 820 });
  await page.goto(`/e2e/connect-phone.html?theme=${theme}&offlan=admin`);
  const notice = page.getByTestId("connect-phone-offlan");
  await expect(notice).toContainText("Noyau n'écoute que cet ordinateur");
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
  await page.screenshot({ path: shotPath(`connect-phone-offlan-${width}-${theme}.png`) });
  await notice.getByRole("button", { name: "Ouvrir au réseau local" }).click();
  await expect(notice).toContainText("noyau service restart");
  expect(await page.evaluate(() => window.opened)).toEqual({ lan: true });
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
});

for (const width of [1280, 390]) test(`Settings › Connect a phone: a member is sent to an administrator (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 820 });
  await page.goto("/e2e/connect-phone.html?offlan=member");
  const notice = page.getByTestId("connect-phone-offlan");
  await expect(notice).toContainText("Demande à un administrateur d'ouvrir Noyau au réseau local.");
  await expect(notice.getByRole("button")).toHaveCount(0);
  const [first, second] = await notice.locator(".nycp-note").evaluateAll((notes) => notes.map((note) => { const { left, top, bottom } = note.getBoundingClientRect(); return { left, top, bottom, size: getComputedStyle(note).fontSize, color: getComputedStyle(note).color }; }));
  expect([second.size, second.color, second.left]).toEqual([first.size, first.color, first.left]);
  expect(second.top).toBeGreaterThanOrEqual(first.bottom);
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
  await page.screenshot({ path: shotPath(`connect-phone-member-${width}.png`) });
});

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) test(`Settings guide each device to trust the certificate once (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route("**/noyau-ca.cer", (route) => route.fulfill({ status: 200, contentType: "application/x-x509-ca-cert", body: "certificate" }));
  await page.goto(`/e2e/connect-phone.html?theme=${theme}`);
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  const head = page.getByTestId("trust-certificate");
  await head.getByRole("button", { name: "Configurer" }).click();
  await expect(page.getByRole("link", { name: "Télécharger le certificat" })).toHaveAttribute("href", "/noyau-ca.cer");
  for (const [system, words] of [["ios", "Réglages des certificats"], ["android", "certificat CA"], ["mac", "Toujours approuver"], ["windows", "racines de confiance"]]) {
    await page.getByLabel("Appareil à configurer").selectOption(system);
    await expect(page.locator(".nytc-steps")).toContainText(words);
    expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
  }
  await page.getByLabel("Appareil à configurer").selectOption("ios");
  await page.screenshot({ path: shotPath(`trust-certificate-${width}-${theme}.png`), fullPage: true });
  // The vite page is served in clear over 127.0.0.1: a secure context whose service worker registers.
  await page.getByRole("button", { name: "Vérifier ce navigateur" }).click();
  await expect(page.locator(".nytc-result")).toBeVisible();
});

test("Without a certificate of its own, Noyau offers nothing to install", async ({ page }) => {
  await page.goto("/e2e/connect-phone.html");
  await expect(page.getByTestId("connect-phone")).toBeVisible();
  await expect(page.getByTestId("trust-certificate")).toHaveCount(0);
});
