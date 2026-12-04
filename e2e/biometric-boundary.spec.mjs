// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
// Observe whether duplicate biometric prompts appear after an event.
const REAUTH_OBSERVATION_MS = 100;

test("Face ID does not reopen for the biometric dialog or duplicate reauthentication events", async ({ page }) => {
  await page.goto("/e2e/biometric-boundary.html");
  await expect(page.getByText("Contenu déverrouillé")).toBeVisible();
  await page.waitForTimeout(REAUTH_OBSERVATION_MS);
  expect(await page.evaluate(() => window.unlockCount)).toBe(1);
  await page.evaluate(() => { window.setAppState({ isActive: true }); window.setAppState({ isActive: true }); });
  await page.waitForTimeout(REAUTH_OBSERVATION_MS);
  expect(await page.evaluate(() => window.unlockCount)).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event("noyau:biometric-reauth")));
  await page.waitForTimeout(REAUTH_OBSERVATION_MS);
  expect(await page.evaluate(() => window.unlockCount)).toBe(1);
  // For 30 s after an unlock, a late 401 does not reopen Face ID; after that, a single new request.
  await page.evaluate(() => { window.testNow += 13000; window.dispatchEvent(new Event("noyau:biometric-reauth")); });
  await page.waitForTimeout(REAUTH_OBSERVATION_MS);
  expect(await page.evaluate(() => window.unlockCount)).toBe(1);
  await page.evaluate(() => { window.testNow += 18000; window.dispatchEvent(new Event("noyau:biometric-reauth")); });
  await expect.poll(() => page.evaluate(() => window.unlockCount)).toBe(2);
  await page.waitForTimeout(REAUTH_OBSERVATION_MS);
  await page.evaluate(() => window.dispatchEvent(new Event("noyau:biometric-reauth")));
  await page.waitForTimeout(REAUTH_OBSERVATION_MS);
  expect(await page.evaluate(() => window.unlockCount)).toBe(2);
  await page.getByLabel("Brouillon").fill("texte conservé");
  await page.evaluate(() => { window.setAppState({ isActive: false }); window.testNow += 10000; window.setAppState({ isActive: true }); });
  await expect(page.getByLabel("Brouillon")).toHaveValue("texte conservé");
  expect(await page.evaluate(() => window.unlockCount)).toBe(2);
  await page.evaluate(() => { window.setAppState({ isActive: false }); window.testNow += 301000; window.setAppState({ isActive: true }); });
  await expect.poll(() => page.evaluate(() => window.unlockCount)).toBe(3);
  await page.waitForTimeout(REAUTH_OBSERVATION_MS);
  await expect(page.getByLabel("Brouillon")).toHaveValue("texte conservé");
  await page.evaluate(() => { window.failUnlock = true; window.setAppState({ isActive: false }); window.testNow += 301000; window.setAppState({ isActive: true }); });
  await expect(page.getByText("Déverrouillage annulé. Touche le bouton quand tu es prêt.")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText("LAErrorUserCancel")).toHaveCount(0);
  await page.getByRole("button", { name: "Désactiver sur ce téléphone" }).click();
  await expect(page.getByLabel("Brouillon")).toHaveValue("texte conservé");
  await page.getByRole("button", { name: "Désactiver", exact: true }).click();
  await expect(page.getByLabel("Brouillon")).toHaveValue("");
});
test("mobile passkey settings text has room and button stays below it", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 }); await page.goto("/e2e/biometric-settings.html");
  const text = page.locator(".biometric-setting > div"); const button = page.locator(".biometric-setting > button");
  const [textBox, buttonBox] = await Promise.all([text.boundingBox(), button.boundingBox()]);
  expect(textBox.width).toBeGreaterThan(200); expect(buttonBox.y).toBeGreaterThanOrEqual(textBox.y + textBox.height);
});
