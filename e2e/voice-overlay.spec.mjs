// SPDX-License-Identifier: AGPL-3.0-only
// Dictation overlay: the composer mic toggles dictation for this agent; the overlay is readable, tidy and easy to stop.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] }, permissions: ["microphone"] });

for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`dictée : panneau lisible, ${label}, ${theme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value); sessionStorage.setItem("noyau:demo-tour-seen", "1"); }, theme);
      await page.goto("/?demo=1&session=demo-atlas-checkout");
      const mic = page.locator(".agent-chat-dictate").first();
      await expect(mic).toBeVisible({ timeout: 15000 });
      await mic.click();
      const overlay = page.locator(".voice-overlay");
      await expect(overlay).toBeVisible();
      await expect(overlay).toContainText("Dictée pour");
      await expect(mic).toHaveAttribute("aria-pressed", "true");
      await page.waitForTimeout(400);
      await page.screenshot({ path: `.data/e2e-results/voice-${label}-${theme}.png` });
      expect(await auditUi(page, { scope: ".voice-overlay" })).toEqual([]);
      // The overlay never covers the composer the dictation writes into.
      const [box, composer] = await Promise.all([overlay.boundingBox(), page.locator(".agent-conversation textarea").first().boundingBox()]);
      const overlaps = box.x < composer.x + composer.width && composer.x < box.x + box.width && box.y < composer.y + composer.height && composer.y < box.y + box.height;
      expect(overlaps).toBe(false);
      // Folded: a slim pill that still stops.
      await overlay.getByRole("button", { name: "Replier" }).click();
      await expect(overlay).toHaveClass(/folded/);
      expect(await auditUi(page, { scope: ".voice-overlay" })).toEqual([]);
      await overlay.getByRole("button", { name: "Couper le micro" }).click();
      await expect(overlay).toBeHidden();
      await expect(mic).toHaveAttribute("aria-pressed", "false");
    });
  }
}

test("dictée : le bouton micro arrête aussi la dictée", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => sessionStorage.setItem("noyau:demo-tour-seen", "1"));
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  const mic = page.locator(".agent-chat-dictate").first();
  await mic.click();
  await expect(page.locator(".voice-overlay")).toBeVisible();
  await page.getByRole("button", { name: "Arrêter la dictée" }).click();
  await expect(page.locator(".voice-overlay")).toBeHidden();
});
