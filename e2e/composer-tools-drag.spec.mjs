// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Composer bar settings: buttons reorder by dragging a grip (mouse, press-and-hold by finger, keyboard), no arrows.
const VIEWPORTS = [["bureau", { width: 1280, height: 900 }, false], ["téléphone", { width: 390, height: 844 }, true]];
const order = (page) => page.locator(".agent-chat-tools-toggles [data-sort-key]").evaluateAll((items) => items.map((item) => item.dataset.sortKey));
const center = async (locator) => { const box = await locator.boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };

async function touchDrag(page, from, to, hold = 450) {
  const cdp = await page.context().newCDPSession(page);
  const point = (x, y) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(from.x, from.y) });
  await page.waitForTimeout(hold);
  for (let step = 1; step <= 12; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(from.x, from.y + ((to.y - from.y) * step) / 12) });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

for (const theme of ["noyau", "light"]) for (const [name, viewport, touch] of VIEWPORTS) {
  test.describe(`${name} ${theme}`, () => {
    test.use({ viewport, hasTouch: touch, isMobile: touch });
    test(`barre du message : ordre par glisser (${name}, ${theme})`, async ({ page }) => {
      await page.addInitScript((theme) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme); }, theme);
      await page.goto("/?demo=1&session=demo-atlas-checkout");
      await page.locator(".agent-chat-more-tools").click();
      await page.getByRole("button", { name: "Configurer la barre d'outils" }).click();
      const list = page.locator(".agent-chat-tools-toggles");
      await expect(list).toBeVisible();
      await expect(page.getByRole("button", { name: /^(Monter|Descendre)/ })).toHaveCount(0);
      expect(await auditUi(page, { scope: ".agent-chat-tools-manage-view", touchMin: touch ? 40 : undefined })).toEqual([]);
      await page.screenshot({ path: `.data/e2e-results/composer-tools-drag-${name}-${theme}.png` });

      const before = await order(page);
      const checkedBefore = await list.locator("[role=switch]").evaluateAll((items) => Object.fromEntries(items.map((item) => [item.closest("[data-sort-key]").dataset.sortKey, item.getAttribute("aria-checked")])));
      const [first, , third] = before;
      const target = await center(list.locator(`[data-sort-key="${third}"]`));
      if (touch) {
        // A press-and-hold anywhere on the row lifts it, like the tab organizer.
        const start = await center(list.locator(`[data-sort-key="${first}"] .agent-chat-tool-chip`));
        await touchDrag(page, start, { x: start.x, y: target.y + 6 });
      } else {
        const start = await center(list.locator(`[data-sort-key="${first}"] .agent-chat-tool-grip`));
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        for (let step = 1; step <= 10; step++) await page.mouse.move(start.x, start.y + ((target.y + 6 - start.y) * step) / 10);
        await page.mouse.up();
      }
      const moved = await order(page);
      expect(moved.indexOf(first)).toBe(2);
      // A drag neither toggles a button on or off, and the order is kept.
      expect(await list.locator("[role=switch]").evaluateAll((items) => Object.fromEntries(items.map((item) => [item.closest("[data-sort-key]").dataset.sortKey, item.getAttribute("aria-checked")])))).toEqual(checkedBefore);
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem("noyau:composer-tools-order-v1") || "null"))).toEqual(moved);

      // Keyboard: Space lifts, arrow moves, Space drops.
      const grip = list.locator(`[data-sort-key="${first}"] .agent-chat-tool-grip`);
      await grip.focus();
      await page.keyboard.press("Space");
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("Space");
      expect((await order(page)).indexOf(first)).toBe(1);
    });
  });
}
