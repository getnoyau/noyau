// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { onPageError } from "./helpers/page-errors.mjs";

// Search of the playbook catalogue: type, combine with a category, nothing found, clear, keyboard.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
test.use({ serviceWorkers: "block", locale: "fr-FR" });
const AUDIT = "Audit de cybersécurité";

for (const { width, height } of [{ width: 1280, height: 860 }, { width: 390, height: 844 }]) for (const theme of ["noyau", "light"]) {
  const phone = width < 760;
  test.describe(`${width} ${theme}`, () => {
    test.use({ viewport: { width, height }, isMobile: phone, hasTouch: phone });
    test("the catalogue is filtered while typing", async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
        localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
      }, theme);
      const errors = [];
      onPageError(page, (error) => errors.push(error.message));
      const audit = async (name) => {
        expect(await auditUi(page, { scope: ".pb-view" }), name).toEqual([]);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/playbook-search-${name}-${width}-${theme}.png` });
      };
      await page.goto("/?demo=1&view=playbooks");
      await page.waitForFunction(() => window.__noyauMounted, null, { timeout: 30_000 });
      const cards = page.locator(".pb-card:not(.pb-skeleton)");
      const field = page.locator(".pb-browse input[type=search]");
      const tab = (name) => page.locator(".pb-filters button", { hasText: name });
      await expect(cards.first()).toBeVisible();
      const all = await cards.count();

      const [box, tabs, view] = await Promise.all([field.boundingBox(), page.locator(".pb-filters").boundingBox(), page.locator(".pb-browse").boundingBox()]);
      if (phone) {
        expect(box.height).toBe(44);
        expect(box.width).toBe(view.width);
        expect(box.y + box.height).toBeLessThanOrEqual(tabs.y);
        expect(await field.evaluate((input) => parseFloat(getComputedStyle(input).fontSize))).toBeGreaterThanOrEqual(16);
      } else {
        expect(Math.abs(box.y + box.height / 2 - (tabs.y + tabs.height / 2)), "on the row of the tabs").toBeLessThanOrEqual(1);
      }
      await audit("catalog");

      await field.fill("CYBERSECURITE audit");
      await expect(cards).toHaveCount(1);
      await expect(cards.first()).toContainText(AUDIT);
      await audit("results");

      await tab("Lancer").click();
      await expect(cards).toHaveCount(0);
      await expect(page.locator(".pb-empty")).toContainText("CYBERSECURITE audit");
      await audit("empty");
      await tab("Construire").click();
      await expect(cards).toHaveCount(1);

      await tab("Lancer").click();
      await page.locator(".pb-empty button").click();
      await expect(field).toHaveValue("");
      await expect(field).toBeFocused();
      expect(await cards.count()).toBeGreaterThan(0);
      await tab("Tout").click();
      await expect(cards).toHaveCount(all);

      await field.fill("audit");
      await field.press("Escape");
      await expect(field).toHaveValue("");
      await expect(cards).toHaveCount(all);
      await field.fill("audit");
      await page.locator(".nyp-search-clear").click();
      await expect(field).toHaveValue("");

      // The search survives a visit to a playbook.
      await field.fill("cybersecurite");
      await cards.first().click();
      await page.locator(".pb-back").click();
      await expect(field).toHaveValue("cybersecurite");
      await expect(cards).toHaveCount(1);
      // A match marked as done is shown, not announced as missing.
      await page.locator(".pb-card-wrap").first().hover();
      await page.getByTestId("pb-card-done").click();
      await expect(page.getByTestId("pb-marked").locator(".pb-card")).toHaveCount(1);
      await expect(page.locator(".pb-empty")).toHaveCount(0);
      await page.getByTestId("pb-card-unmark").click();

      if (!phone) {
        await field.fill("");
        await field.blur();
        await page.keyboard.press("/");
        await expect(field).toBeFocused();
        await expect(field).toHaveValue("");
        await page.keyboard.type("a/b");
        await expect(field, "a slash can be typed").toHaveValue("a/b");
        await page.keyboard.press("Control+k");
        await expect(page.locator(".palette-input input")).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(page.locator(".palette-input")).toHaveCount(0);
        await expect(field, "closing the global search leaves this one alone").toHaveValue("a/b");
      }
      expect(errors).toEqual([]);
    });
  });
}
