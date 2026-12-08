// SPDX-License-Identifier: AGPL-3.0-only
// Calm states (working, done, available) show the coloured dot alone; the word stays for screen readers.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

const CALM_WORDS = /\b(working|done|available|idle)\b/i;

// Text a sighted user reads: screen-reader-only words removed.
const visibleText = (locator) => locator.evaluate((node) => {
  const copy = node.cloneNode(true);
  copy.querySelectorAll(".ny-sr-only").forEach((hidden) => hidden.remove());
  return copy.textContent;
});

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`conversation top bar and switcher chips show no calm state word (${width} px, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 860 });
    await seedDemo(page, { theme, lang: "en", tourSeen: true });
    await page.goto("/?demo=1&session=demo-helix-api", { timeout: 60_000 });
    const chips = page.locator(".terminal-agent-switcher");
    await expect(chips).toBeVisible({ timeout: 30_000 });
    const toolbar = page.locator(".terminal-toolbar");
    expect(await visibleText(chips)).not.toMatch(CALM_WORDS);
    expect(await visibleText(toolbar)).not.toMatch(CALM_WORDS);
    await expect(chips.getByRole("button", { name: /Public API v2/ })).toHaveAccessibleName(/working/);
    expect(await auditUi(page, { scope: ".terminal-switcher-row" })).toEqual([]);
    expect(await auditUi(page, { scope: ".terminal-toolbar" })).toEqual([]);
    await page.screenshot({ path: shotPath(`status-words-conversation-${width}-${theme}.png`), clip: { x: 0, y: 0, width, height: 220 } });
  });
}

for (const theme of ["noyau", "light"]) {
  test(`phone thread list shows no calm state word (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedDemo(page, { theme, lang: "en", tourSeen: true });
    await page.goto("/?demo=1", { timeout: 60_000 });
    await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
    const list = page.locator(".ny-m-threads");
    await expect(list.locator("[data-thread-section]").first()).toBeVisible();
    for (const row of await list.locator(".ny-m-thread small").all()) expect(await visibleText(row)).not.toMatch(CALM_WORDS);
    expect(await auditUi(page, { scope: ".ny-m-threads" })).toEqual([]);
    await page.screenshot({ path: shotPath(`status-words-threads-390-${theme}.png`) });
  });
}
