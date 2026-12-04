// SPDX-License-Identifier: AGPL-3.0-only
// Phone notes editor: the back chevron and its label share one vertical centre.
import { test, expect } from "@playwright/test";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
for (const theme of ["dark", "light"]) test(`notes back aligned ${theme}`, async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  await page.goto("/e2e/notes.html");
  if (theme === "light") await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.locator(".nyn-item, [role=option], li button").filter({ hasText: "Idées en vrac" }).first().click();
  const back = page.locator(".nyn-back");
  await expect(back).toBeVisible();
  const [a, b] = await Promise.all([back.locator("svg").boundingBox(), back.locator("span").boundingBox()]);
  await page.screenshot({ path: test.info().outputPath(`notes-back-${theme}.png`), clip: { x: 0, y: 0, width: 390, height: 140 } });
  expect(Math.abs((a.y + a.height / 2) - (b.y + b.height / 2))).toBeLessThan(1.5);
});
