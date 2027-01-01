// SPDX-License-Identifier: AGPL-3.0-only
// A long conversation of a real server opens on its last message, even when the fonts arrive after the text.
import { chromium, webkit, test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { CLAUDE_CLI, openThread } from "./helpers/real-thread.mjs";
import { shotPath } from "./helpers/shots.mjs";

let noyau;
test.describe.configure({ mode: "parallel", timeout: 90_000 });
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: CLAUDE_CLI }); });
test.afterAll(async () => { await noyau?.stop(); });

const long = (index) => `Step ${index}: ${"check the basket, the prices, the delivery text and the pictures of the shop; ".repeat(1 + (index % 5))}`;

// Safari does not hold the reader's place by itself when the text above grows; Chromium does.
for (const [engine, width] of [[chromium, 1280], [chromium, 390], [webkit, 1280], [webkit, 390]]) {
  test(`a long thread opens at its end, ${engine.name()} ${width} px`, async () => {
    const browser = await engine.launch();
    const { agent, page, close } = await openThread(noyau, browser, width);
    try {
      for (let index = 1; index <= 60; index += 1) await agent.ask(long(index));
      await agent.become("idle");
      // The fonts come once the thread is read, as on a slow link.
      let sendFonts; let fonts = 0;
      const isRead = new Promise((resolve) => { sendFonts = resolve; });
      await page.route("**/fonts/*.woff2", async (route) => { fonts += 1; await isRead; await route.continue(); });
      await page.reload({ waitUntil: "domcontentloaded" });
      const feed = page.locator(".agent-chat-feed");
      const gap = () => feed.evaluate((node) => Math.round(node.scrollHeight - node.scrollTop - node.clientHeight));
      await expect(feed).toContainText("Step 60:", { timeout: 30_000 });
      // At rest: no clock redraws the thread behind the test's back.
      await expect(page.locator(".ny-working-elapsed")).toHaveCount(0, { timeout: 20_000 });
      await expect.poll(gap).toBeLessThanOrEqual(1);
      const before = await feed.evaluate((node) => node.scrollHeight);
      expect(fonts).toBeGreaterThan(0);
      sendFonts();
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      expect(await feed.evaluate((node) => node.scrollHeight), "the fonts change the height of the thread").not.toBe(before);
      expect(await gap()).toBeLessThanOrEqual(1);
      await expect(page.locator(".agent-chat-message", { hasText: "Step 60:" })).toBeInViewport();
      await page.screenshot({ path: shotPath(`thread-end-${engine.name()}-${width}.png`) });
    } finally { await close(); await browser.close(); }
  });
}
