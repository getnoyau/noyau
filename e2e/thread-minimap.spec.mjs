// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";
import { openRich as openBench } from "./helpers/display-fixture.mjs";

// Observe briefly for a minimap that must not appear on a short thread.
const MINIMAP_ABSENCE_WINDOW_MS = 300;

// The test bench lets the page grow: the thread is bounded as in the app, so that it scrolls.
async function openRich(page, options) {
  await openBench(page, options);
  await page.addStyleTag({ content: `.agent-chat-layout{flex:none!important;height:${options.height - 200}px!important}` });
}

const long = Array.from({ length: 8 }, (_, index) => `Paragraphe ${index + 1} : détail de l'analyse, avec assez de texte pour occuper une ligne entière du fil de conversation.`).join("\n\n");
const messages = Array.from({ length: 6 }, (_, index) => [
  { direction: "in", kind: "founder", text: `Demande ${index + 1} : vérifie le module ${index + 1}`, at: 1700000000000 + index * 10000 },
  { direction: "out", kind: "reply", text: `Réponse ${index + 1}.\n\n${long}`, at: 1700000000000 + index * 10000 + 5000 },
]).flat();

for (const theme of ["noyau", "light"]) test(`thread minimap on desktop (${theme})`, async ({ page }) => {
  await openRich(page, { theme, width: 1440, height: 900, messages });
  const map = page.locator(".ny-minimap");
  await expect(map).toBeVisible();
  await expect(map.locator(".ny-minimap-mark.user")).toHaveCount(6);
  await expect(map.locator(".ny-minimap-mark:not(.user)")).toHaveCount(6);
  // The rail stays inside the thread, on the right, without covering the text.
  const rail = await map.boundingBox();
  const feed = await page.locator(".agent-chat-feed").boundingBox();
  const text = await page.locator(".agent-chat-message").first().boundingBox();
  expect(rail.x + rail.width).toBeLessThanOrEqual(feed.x + feed.width);
  expect(rail.x).toBeGreaterThan(text.x + text.width);
  if (theme === "noyau") await page.locator(".agent-chat-layout").screenshot({ path: shotPath("affichage-apres-minimap.png") });
  // Click on the first request: the thread scrolls up to it.
  await page.locator(".agent-chat-feed").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await map.locator(".ny-minimap-mark.user").first().click();
  await expect(page.locator(".agent-chat-message.user").first()).toBeInViewport();
  const thumb = await map.locator(".ny-minimap-thumb").boundingBox();
  expect(thumb.y - rail.y).toBeLessThan(rail.height / 3);
});

test("minimap absent on phone and on a short thread", async ({ page }) => {
  await openRich(page, { theme: "noyau", width: 390, height: 844, messages });
  await expect(page.locator(".agent-chat-message").first()).toBeAttached();
  await expect(page.locator(".ny-minimap")).toBeHidden();
  await openRich(page, { theme: "noyau", width: 1440, height: 900, messages: messages.slice(0, 2) });
  await expect(page.locator(".agent-chat-message").first()).toBeVisible();
  await page.waitForTimeout(MINIMAP_ABSENCE_WINDOW_MS);
  await expect(page.locator(".ny-minimap")).toHaveCount(0);
});
