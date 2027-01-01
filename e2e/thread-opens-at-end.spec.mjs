// SPDX-License-Identifier: AGPL-3.0-only
// A conversation opens on its last message and stays there when its content changes height late, in a feed bounded like the app's.
import { test, expect } from "@playwright/test";

const START_MS = 1_700_000_000_000;
const thread = (count, name = "Page") => Array.from({ length: count }, (_, index) => ({ direction: index % 2 ? "out" : "in", kind: index % 2 ? "reply" : "founder", final: true, at: START_MS + index * 60_000, text: `${name} ${index + 1}.\n\n${"The basket, the prices and the delivery text are right. ".repeat(index % 2 ? 6 : 1)}` }));
const feedOf = (page) => page.locator(".agent-chat-feed");
const gapOf = (page) => feedOf(page).evaluate((node) => Math.round(node.scrollHeight - node.scrollTop - node.clientHeight));
// A change of height that adds nothing to the page, as a late font does: the text size of Settings > Appearance.
const setTextSize = (page, size) => page.evaluate((value) => { document.documentElement.dataset.threadText = value; }, size);

async function open(page, width, messages = thread(24)) {
  await page.setViewportSize({ width, height: 844 });
  await page.addInitScript((list) => { localStorage.setItem("noyau:lang", "en"); window.fixtureStatus = "idle"; window.fixtureMessages = list; }, messages);
  await page.goto("/e2e/agent-conversation-themed.html?theme=noyau");
  await page.addStyleTag({ content: ".agent-chat-layout{flex:none!important;height:600px!important}" });
  await expect(feedOf(page)).toContainText(`Page ${messages.length}.`);
  await expect.poll(() => gapOf(page)).toBeLessThanOrEqual(1);
}

for (const width of [1280, 390]) {
  test(`text that grows late does not push the end away, ${width} px`, async ({ page }) => {
    await open(page, width);
    const before = await feedOf(page).evaluate((node) => node.scrollHeight);
    await setTextSize(page, "large");
    await expect.poll(() => feedOf(page).evaluate((node) => node.scrollHeight)).toBeGreaterThan(before + 120);
    await expect.poll(() => gapOf(page)).toBeLessThanOrEqual(1);
  });

  test(`a reader who moved up is not brought back, ${width} px`, async ({ page }) => {
    await open(page, width);
    await feedOf(page).hover();
    await page.mouse.wheel(0, -60);
    await expect.poll(() => gapOf(page)).toBeGreaterThan(40);
    await setTextSize(page, "large");
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await gapOf(page)).toBeGreaterThan(40);
  });

  test(`a scroll in one conversation does not stop the next one short of its end, ${width} px`, async ({ page }) => {
    await open(page, width);
    await feedOf(page).hover();
    await page.mouse.wheel(0, -900);
    await expect.poll(() => gapOf(page)).toBeGreaterThan(500);
    await page.getByRole("button", { name: "Changer de test" }).dispatchEvent("click");
    await expect(feedOf(page)).toContainText("Page 24.");
    await expect.poll(() => gapOf(page)).toBeLessThanOrEqual(1);
    await page.waitForTimeout(300);
    expect(await gapOf(page)).toBeLessThanOrEqual(1);
  });
}
