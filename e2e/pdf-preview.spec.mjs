// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
test("pdf preview renders every page as a canvas", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/pdf-preview.html");
  // Chargement du worker pdf.js puis rendu des pages : lent quand la machine est chargée.
  const pages = page.locator("canvas.pdf-preview-page"); await expect(pages).toHaveCount(2, { timeout: 30_000 });
  await expect(pages.first()).toHaveAttribute("aria-label", "demo.pdf — page 1");
  expect(await pages.first().evaluate((node) => node.getBoundingClientRect().width)).toBeLessThanOrEqual(390);
});
test("closing the pdf preview does not crash", async ({ page }) => {
  const errors = []; page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/e2e/pdf-preview.html"); await expect(page.locator("canvas.pdf-preview-page")).toHaveCount(2, { timeout: 30_000 });
  await page.evaluate(() => window.unmountPreview()); await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});
