// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE } from "./helpers/devices.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Phone: dashboard search and « À traiter » close with « Annuler ».
test.use({ serviceWorkers: "block", locale: "fr-FR", ...PHONE });

test("search and To handle can be cancelled on phone", async ({ page }) => {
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

// The screen control banner and its styles load after the home: held back here, their arrival must not move what is about to
// be tapped. Other views ask for the same styles when idle, so those are held too.
test("the phone home does not move when the screen control banner arrives", async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(/screen-control(-banner\.jsx|\.css)/, async (route) => { await held; await route.continue(); });
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1", { waitUntil: "commit" });
  const search = page.locator(".mobile-home-search");
  await expect(search).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const before = await search.boundingBox();
  release();
  // Applied, whoever asked for it first: that is when an empty slot stops taking room.
  await page.waitForFunction(() => [...document.styleSheets].some((sheet) => [...sheet.cssRules].some((rule) => rule.selectorText === ".nyds-banner-dot" || rule.selectorText?.startsWith(".nyds-banner"))));
  await page.waitForTimeout(500);
  expect(await search.boundingBox()).toEqual(before);
});

// Palette "needs you" rows: the name keeps its space, the cross is a touch target, nothing overflows.
for (const scheme of ["dark", "light"]) test(`Needs-you rows readable on phone (${scheme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: scheme });
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1");
  await expect(page.locator(".workspace-dock")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:palette", { detail: { inbox: true } })));
  const row = page.locator(".palette-row:has(.palette-dismiss)").first();
  await expect(row).toBeVisible();
  const m = await row.evaluate((n) => {
    const box = (q) => n.querySelector(q)?.getBoundingClientRect();
    return { row: n.getBoundingClientRect().width, title: box("strong").width, close: box(".palette-dismiss") };
  });
  await page.screenshot({ path: shotPath(`palette-inbox-${scheme}.png`) });
  expect(m.title).toBeGreaterThan(m.row * 0.35);
  expect(m.close.width).toBeGreaterThanOrEqual(36);
  expect(await auditUi(page, { scope: ".palette" })).toEqual([]);
});
