// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from '@playwright/test';
import { auditUi } from './ui-audit.mjs';

for (const theme of ['noyau', 'light']) for (const width of [1280, 390]) {
  test(`Notes lazy view: ${theme}, ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((value) => {
      localStorage.setItem('noyau:demo', '1');
      localStorage.setItem('noyau:demo-theme', value);
      localStorage.setItem('noyau:theme', value);
      localStorage.setItem('noyau:lang', 'fr');
    }, theme);
    await page.goto('/?view=notes');
    await expect(page.locator('.nyn-item').first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.boot')).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath(`perf-notes-${theme}-${width}.png`) });
    // Compact tag/count chips deliberately have a tight inset, unlike cards.
    expect(await auditUi(page, { scope: '.nyn', ignore: ['.nyn-tags button'] })).toEqual([]);
  });
}
