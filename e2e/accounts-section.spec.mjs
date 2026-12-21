// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => { await seedStorage(page); });

test("accounts section: every engine has + and −, engines not installed stay folded", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/e2e/accounts-section.html");
  const accounts = page.locator("#comptes");
  await expect(accounts.locator(".nyaccts-group")).toHaveCount(4);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/accounts-default-1280.png`, fullPage: true });
  await expect(accounts.getByRole("button", { name: /^Ajouter un compte à / })).toHaveCount(4);
  // The accounts are on screen at once; no install row of an absent engine sits above them.
  const box = await accounts.boundingBox();
  expect(box.y + box.height).toBeLessThan(900);
  const folded = page.locator(".nyaccts-fold");
  await expect(folded).toContainText("7 autres moteurs");
  await expect(page.getByText("Opencode", { exact: true })).toBeHidden();
  await folded.getByRole("button", { name: "7 autres moteurs" }).click();
  await expect(page.getByText("Opencode", { exact: true })).toBeVisible();

  // Antigravity takes a second account through the same flow, then − removes it after a confirmation.
  const agy = accounts.locator(".nyaccts-group[data-engine=antigravity]");
  await agy.getByRole("button", { name: "Ajouter un compte à Antigravity" }).click();
  await agy.getByLabel("Nom du compte Antigravity").fill("Travail");
  await agy.getByRole("button", { name: "Ajouter un compte", exact: true }).click();
  await expect(agy.locator(".nyacc-row")).toHaveCount(2);
  await agy.getByRole("button", { name: "Retirer le compte Travail" }).click();
  expect(await page.evaluate(() => window.confirms.length)).toBe(1);
  await expect(agy.locator(".nyacc-row")).toHaveCount(1);
});

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`accounts section ergonomics (${width} px, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/e2e/accounts-section.html?theme=${theme}`);
    const accounts = page.locator("#comptes");
    await expect(accounts.locator(".nyaccts-group")).toHaveCount(4);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/accounts-default-${width}-${theme}.png`, fullPage: true });
    expect(await auditUi(page, { scope: "#comptes" })).toEqual([]);
    await accounts.getByRole("button", { name: "Ajouter un compte à Antigravity" }).click();
    await accounts.getByRole("button", { name: "Ajouter un compte à Claude" }).click();
    await page.getByRole("button", { name: "7 autres moteurs" }).click();
    expect(await auditUi(page, { scope: "#comptes" })).toEqual([]);
    expect(await auditUi(page, { scope: ".engine-providers-settings" })).toEqual([]);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/accounts-section-${width}-${theme}.png`, fullPage: true });
  });
}
