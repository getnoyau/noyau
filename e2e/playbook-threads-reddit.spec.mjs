// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const BOOKS = { "threads-account": "Threads profile for the brand", "reddit-account": "Reddit account for the brand" };

for (const [size, viewport] of [["desktop", { width: 1280, height: 860 }], ["phone", { width: 390, height: 844 }]]) {
  test.describe(size, () => {
    test.use({ viewport, hasTouch: size === "phone" });
    for (const [id, title] of Object.entries(BOOKS)) {
      test(`${id}: its page and its run hold at ${viewport.width} px`, async ({ page }) => {
        await page.addInitScript(() => {
          localStorage.setItem("noyau:lang", "en"); localStorage.setItem("noyau:theme", "noyau"); localStorage.setItem("noyau:demo-theme", "noyau");
          localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
        });
        await page.goto("/?demo=1&view=playbooks");
        await page.waitForFunction(() => window.__noyauMounted, null, { timeout: 30_000 });
        await page.locator(".pb-card:not(.pb-skeleton)").filter({ hasText: title }).click();
        await expect(page.locator(".pb-detail-hero h2")).toHaveText(title);
        expect(await auditUi(page, { scope: ".pb-view" })).toEqual([]);
        await page.screenshot({ path: shotPath(`${id}-page-${size}.png`), fullPage: true });
        await page.locator(".pb-apply button.primary").click();
        await expect(page.locator(".pb-quiz-card, .pb-run").first()).toBeVisible();
        expect(await auditUi(page, { scope: ".pb-view" })).toEqual([]);
        await page.screenshot({ path: shotPath(`${id}-run-${size}.png`), fullPage: true });
      });
    }
  });
}
