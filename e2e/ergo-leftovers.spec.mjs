// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage, seedDemo } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Leftovers of the settings ergonomics pass: PR chip touch target, Aide, settings header, Runners, snooze presets.
const VIEWPORTS = [["desktop", { width: 1280, height: 800 }, false], ["phone", { width: 390, height: 844 }, true]];

for (const theme of ["noyau", "light"]) for (const [name, viewport, touch] of VIEWPORTS) {
  test.describe(`${name} ${theme}`, () => {
    test.use({ viewport, hasTouch: touch, isMobile: touch, serviceWorkers: "block" });
    test.beforeEach(async ({ page }) => {
      await seedDemo(page, { lang: null, theme });
    });
    const touchMin = touch ? 40 : undefined;

    test(`header PR chip (${name}, ${theme})`, async ({ page }) => {
      await page.goto("/?demo=1&session=demo-atlas-checkout");
      const chip = page.locator(".terminal-identity .ny-pr-chip").first();
      await expect(chip).toBeVisible({ timeout: 60000 });
      const box = await chip.boundingBox();
      const title = await page.locator(".terminal-identity > strong").boundingBox();
      if (touch) {
        expect(box.height).toBeGreaterThanOrEqual(40);
        expect(box.width).toBeGreaterThanOrEqual(40);
        // Chip on the status line under the name: its visible face never covers the name (the 40 px hit area may).
        const face = await chip.locator(".ny-pr-chip-face").boundingBox();
        const overlaps = face.x < title.x + title.width && title.x < face.x + face.width && face.y < title.y + title.height && title.y < face.y + face.height;
        expect(overlaps).toBe(false);
      } else {
        expect(box.y).toBeGreaterThan(title.y);
      }
      await page.screenshot({ path: shotPath(`leftovers-pr-chip-${name}-${theme}.png`) });
      expect(await auditUi(page, { scope: ".terminal-toolbar", touchMin })).toEqual([]);
    });

    test(`Aide, Runners, Fils settings (${name}, ${theme})`, async ({ page }) => {
      await page.goto("/?demo=1&view=settings&section=aide");
      await expect(page.getByRole("button", { name: "Faire la visite guidée" }).or(page.getByText("Faire la visite guidée")).first()).toBeVisible({ timeout: 60000 });
      // Tour not done yet: a single entry, no second "Visite guidée" card.
      await expect(page.locator("main").getByText(/^Visite guidée$/)).toHaveCount(0);
      await expect(page.locator("h1:visible", { hasText: "Application" })).toHaveCount(0);
      expect(await auditUi(page, { touchMin })).toEqual([]);

      await page.goto("/?demo=1&view=settings&section=runners");
      const tools = page.locator(".nyr-resource-main small", { hasText: "pour les agents" }).first();
      await expect(tools).toBeVisible({ timeout: 60000 });
      expect(await tools.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      expect(await auditUi(page, { touchMin })).toEqual([]);

      await page.goto("/?demo=1&view=settings&section=fils");
      const presets = page.locator(".ny-snooze-presets .ny-snooze-label");
      await expect(presets.first()).toBeVisible({ timeout: 60000 });
      expect(await presets.allInnerTexts()).toEqual(["1 heure", "3 heures", "ce soir 19:00", "demain 9:00", "lundi 9:00"]);
      expect(await auditUi(page, { touchMin })).toEqual([]);
      await page.screenshot({ path: shotPath(`leftovers-fils-${name}-${theme}.png`) });
    });
  });
}

test("snooze presets translated to English", async ({ page }) => {
  await seedStorage(page, { lang: "en", demo: true });
  await page.goto("/?demo=1&view=settings&section=fils");
  const presets = page.locator(".ny-snooze-presets .ny-snooze-label");
  await expect(presets.first()).toBeVisible({ timeout: 60000 });
  const labels = await presets.allInnerTexts();
  expect(labels[0]).toBe("1 hour");
  expect(labels[1]).toBe("3 hours");
  expect(labels.join(" ")).not.toMatch(/heure|soir|demain|lundi/);
});
