// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Téléphone : la recherche du tableau de bord et « À traiter » se referment par « Annuler ».
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("recherche et À traiter annulables au téléphone", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("noyau:demo", "1"));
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

import { auditUi } from "./ui-audit.mjs";

// Lignes « À traiter » : le nom garde la place, cloche et croix en cibles tactiles, rien ne déborde.
for (const scheme of ["dark", "light"]) test(`lignes À traiter lisibles au téléphone (${scheme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: scheme });
  await page.addInitScript(() => localStorage.setItem("noyau:demo", "1"));
  await page.goto("/?demo=1");
  await expect(page.locator(".workspace-dock")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:palette", { detail: { inbox: true } })));
  const row = page.locator(".palette-row:has(.palette-dismiss)").first();
  await expect(row).toBeVisible();
  const m = await row.evaluate((n) => {
    const box = (q) => n.querySelector(q)?.getBoundingClientRect();
    return { row: n.getBoundingClientRect().width, title: box("strong").width, bell: box(".palette-rule-wrap"), close: box(".palette-dismiss") };
  });
  await page.screenshot({ path: `.data/e2e-results/palette-inbox-${scheme}.png` });
  expect(m.title).toBeGreaterThan(m.row * 0.35);
  expect(m.bell.width).toBeGreaterThanOrEqual(36);
  expect(m.close.width).toBeGreaterThanOrEqual(36);
  expect(await auditUi(page, { scope: ".palette" })).toEqual([]);
});
