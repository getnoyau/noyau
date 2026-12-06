// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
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

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`Face ID lockout offers password and a manual retry (${width}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => { window.failUnlock = "LOCKOUT"; });
    await page.goto("/e2e/biometric-boundary.html");
    await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, theme);
    await expect(page.getByRole("alert")).toBeVisible();
    await page.getByRole("button", { name: "Utiliser mon mot de passe" }).click();
    const input = page.getByRole("textbox", { name: "Identifiant" });
    await expect(input).toHaveCount(0);
    const password = page.getByLabel("Mot de passe", { exact: true });
    await expect(password).toBeFocused();
    expect(await auditUi(page, { scope: ".biometric-unlock" })).toEqual([]);
    await page.screenshot({ path: shotPath(`face-id-password-${width}-${theme}.png`) });
    await password.fill("wrong");
    await password.press("Enter");
    await expect(page.getByRole("alert")).toBeVisible();
    expect(await page.evaluate(() => window.passwordProfile)).toBe("owner");
    if (width === 390) {
      await page.evaluate(() => { window.failUnlock = false; });
      await page.getByRole("button", { name: "Réessayer avec Face ID" }).click();
      expect(await page.evaluate(() => window.unlockCount)).toBe(2);
    } else {
      await password.fill("test-password");
      await password.press("Enter");
    }
    await expect(page.getByText("Contenu déverrouillé")).toBeVisible();
  });
}
