// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE } from "./helpers/devices.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Phone: dashboard search and « À traiter » close with « Annuler ».
test.use({ serviceWorkers: "block", locale: "fr-FR", ...PHONE });

test("search and À traiter can be cancelled on phone", async ({ page }) => {
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1");
  await expect(page.locator(".workspace-dock")).toBeVisible();
  await page.locator(".mobile-home-search").click();
  const cancel = page.locator(".palette .palette-cancel");
  await expect(cancel).toBeVisible();
  expect((await cancel.boundingBox()).height).toBeGreaterThanOrEqual(36);
  await cancel.click();
  await expect(page.locator(".palette")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:palette", { detail: { inbox: true } })));
  await expect(cancel).toBeVisible();
  await cancel.click();
  await expect(page.locator(".palette")).toHaveCount(0);
});

// « À traiter » rows: the name keeps its space, bell and cross are touch targets, nothing overflows.
for (const scheme of ["dark", "light"]) test(`À traiter rows readable on phone (${scheme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: scheme });
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1");
  await expect(page.locator(".workspace-dock")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:palette", { detail: { inbox: true } })));
  const row = page.locator(".palette-row:has(.palette-dismiss)").first();
  await expect(row).toBeVisible();
  const m = await row.evaluate((n) => {
    const box = (q) => n.querySelector(q)?.getBoundingClientRect();
    return { row: n.getBoundingClientRect().width, title: box("strong").width, bell: box(".palette-rule-wrap"), close: box(".palette-dismiss") };
  });
  await page.screenshot({ path: shotPath(`palette-inbox-${scheme}.png`) });
  expect(m.title).toBeGreaterThan(m.row * 0.35);
  expect(m.bell.width).toBeGreaterThanOrEqual(36);
  expect(m.close.width).toBeGreaterThanOrEqual(36);
  expect(await auditUi(page, { scope: ".palette" })).toEqual([]);
});
