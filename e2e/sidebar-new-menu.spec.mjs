// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// The sidebar blurs its backdrop, which traps fixed children: the menu must float over the page, whole, without its own scrollbar.
for (const theme of ["noyau", "light"]) test(`sidebar New menu floats over the page (${theme})`, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto(`/?demo=1&theme=${theme}`);
  const trigger = page.locator(".ny-sidebar .ny-new-button");
  await trigger.click();
  const menu = page.locator(".ny-new-pop");
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  const sidebar = await page.locator(".ny-sidebar").boundingBox();
  expect(box.width).toBeGreaterThan(sidebar.width);
  expect(await menu.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  expect(await auditUi(page, { scope: ".ny-new-pop" })).toEqual([]);
  expect(await auditUi(page, { scope: ".ny-sidebar-actions" })).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await trigger.click();
  await menu.locator('[data-new="task"]').click();
  await expect(menu).toHaveCount(0);
});
