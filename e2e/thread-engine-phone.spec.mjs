// SPDX-License-Identifier: AGPL-3.0-only
// Phone thread list: the engine logo (Claude, Codex…) stays visible when the avatar shows the project logo.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
for (const theme of ["noyau", "light"]) test(`logo moteur téléphone ${theme}`, async ({ page }) => {
  await page.addInitScript((t) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:theme", t); localStorage.setItem("noyau:demo-theme", t); }, theme);
  await page.goto("/?demo=1");
  await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
  await expect(page.locator(".ny-m-threads")).toBeVisible();
  await page.waitForTimeout(800);
  expect(await page.locator(".ny-m-thread-engine").count()).toBeGreaterThan(0);
  expect(await auditUi(page, { scope: ".ny-m-threads", touchMin: 40 })).toEqual([]);
});
