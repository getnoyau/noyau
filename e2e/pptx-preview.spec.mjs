// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { DESKTOP_VIEWPORT } from "./helpers/devices.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { onPageError } from "./helpers/page-errors.mjs";

// echarts is pinned to a patched major through package.json overrides: the chart must still draw.
test("pptx preview draws a slide chart", async ({ page }) => {
  const errors = []; onPageError(page, (error) => errors.push(error.message));
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await page.goto("/e2e/pptx-preview.html");
  await expect(page.locator(".pptx-preview-slides")).toContainText("Ventes", { timeout: 30_000 });
  const chart = page.locator(".pptx-preview-slides [_echarts_instance_]");
  await expect(chart).toBeVisible({ timeout: 30_000 });
  for (const label of ["T1", "T2", "T3"]) await expect(chart.locator("svg text", { hasText: label })).toHaveCount(1);
  expect(await chart.locator("svg path").count()).toBeGreaterThanOrEqual(3);
  await expect(page.locator(".project-file-preview-error")).toHaveCount(0);
  await page.screenshot({ path: shotPath("pptx-chart.png") });
  await page.evaluate(() => window.unmountPreview());
  expect(errors).toEqual([]);
});
