// SPDX-License-Identifier: AGPL-3.0-only
// Phone composer: tapping the field must not move the mic, "…" or Send, and the model chip must not stretch.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

for (const theme of ["noyau", "light"]) {
  test(`téléphone : le micro ne bouge pas quand on touche le champ, ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:demo-theme", value); sessionStorage.setItem("noyau:demo-tour-seen", "1"); }, theme);
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    const mic = page.locator(".agent-chat-dictate").first();
    await expect(mic).toBeVisible({ timeout: 15000 });
    const where = () => page.evaluate(() => Object.fromEntries([".agent-chat-dictate", ".agent-chat-more-tools", ".agent-chat-send"].map((s) => [s, Math.round(document.querySelector(s).getBoundingClientRect().x)])));
    const idle = await where();
    await page.getByLabel("Message à l’agent").click();
    await expect(page.locator(".agent-chat-actions .engine-chip")).toBeVisible();
    expect(await where()).toEqual(idle);
    const chip = await page.locator(".agent-chat-actions .engine-chip").evaluate((el) => el.getBoundingClientRect().width - el.scrollWidth);
    expect(Math.abs(chip)).toBeLessThanOrEqual(2);
    expect(await auditUi(page, { scope: ".agent-chat-actions", touchMin: 36 })).toEqual([]);
  });
}

for (const theme of ["noyau", "light"]) {
  test(`bureau 1280×720 : le panneau « Plus d’outils » tient dans l'écran, ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:demo-theme", value); sessionStorage.setItem("noyau:demo-tour-seen", "1"); }, theme);
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    await page.getByRole("button", { name: "Plus d’outils" }).click();
    const panel = page.getByRole("dialog", { name: "Outils du message" });
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    await page.waitForTimeout(600);
    await page.screenshot({ path: `.data/e2e-results/tools-sheet-1280-${theme}.png` });
    expect(await auditUi(page, { scope: ".agent-chat-tools-panel" })).toEqual([]);
  });
}
