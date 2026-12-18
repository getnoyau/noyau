// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { onPageError } from "./helpers/page-errors.mjs";

// Negative check: a crash on unmount would surface as a page error within this window.
const UNMOUNT_ERROR_WINDOW_MS = 300;
test("pdf preview renders every page as a canvas", async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT); await page.goto("/e2e/pdf-preview.html");
  // pdf.js worker loading then page rendering: slow when the machine is loaded.
  const pages = page.locator("canvas.pdf-preview-page"); await expect(pages).toHaveCount(2, { timeout: 30_000 });
  await expect(pages.first()).toHaveAttribute("aria-label", "demo.pdf — page 1");
  expect(await pages.first().evaluate((node) => node.getBoundingClientRect().width)).toBeLessThanOrEqual(390);
});
test("closing the pdf preview does not crash", async ({ page }) => {
  const errors = []; onPageError(page, (error) => errors.push(error.message));
  await page.goto("/e2e/pdf-preview.html"); await expect(page.locator("canvas.pdf-preview-page")).toHaveCount(2, { timeout: 30_000 });
  await page.evaluate(() => window.unmountPreview()); await page.waitForTimeout(UNMOUNT_ERROR_WINDOW_MS);
  expect(errors).toEqual([]);
});
