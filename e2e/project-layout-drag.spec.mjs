// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { touchDrag, CDP_ONLY } from "./helpers/touch.mjs";

// Space touch moves to simulate a real drag.
const TOUCH_MOVE_INTERVAL_MS = 16;

// Tab layout editor: grip drag (mouse on desktop, press-and-hold on touch), keyboard lift, organizing as its own mode.
const VIEWPORTS = [["bureau", { width: 1280, height: 900 }, false], ["téléphone", { width: 390, height: 844 }, true]];
const rows = (page) => page.locator(".pw-layout-editor li[data-tab]").evaluateAll((items) => items.map((item) => item.dataset.tab));
const tabNames = async (page) => (await page.locator(".pw-tabs > button:not(.pw-tabs-organize)").allInnerTexts()).map((text) => text.split("\n")[0].trim());

async function open(page, theme) {
  await seedDemo(page, { lang: null, theme });
  await page.goto("/?demo=1&view=projects");
  await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click();
  await expect(page.locator(".pw-tabs")).toBeVisible();
}

// iPhone Safari sends pointercancel once a still press turns into its own long-press gesture.
function sendPointerCancel(page) {
  return page.evaluate(() => {
    const grip = document.querySelector(".pw-layout-grip");
    grip.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1, pointerType: "touch" }));
  });
}

const center = async (locator) => { const box = await locator.boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };

for (const theme of ["noyau", "light"]) for (const [name, viewport, touch] of VIEWPORTS) {
  test.describe(`${name} ${theme}`, () => {
    test.use({ viewport, hasTouch: touch, isMobile: touch });
    test(`reorder tabs by dragging (${name}, ${theme})`, async ({ page, browserName }) => {
      test.skip(touch && browserName !== "chromium", CDP_ONLY);
      await open(page, theme);
      const tabs = page.locator(".pw-tabs");
      const organize = page.locator(".pw-tabs-organize");
      await expect(tabs.locator("button[aria-pressed=true]")).toHaveCount(1);

      // Organizing replaces the tab content: no tab pressed, settings icon pressed, no panel.
      await organize.click();
      const editor = page.locator(".pw-layout-editor");
      await expect(editor).toBeVisible();
      await expect(organize).toHaveAttribute("aria-pressed", "true");
      await expect(tabs.locator("button:not(.pw-tabs-organize)[aria-pressed=true]")).toHaveCount(0);
      await expect(page.locator(".pw-tiles")).toHaveCount(0);
      await expect(editor.getByRole("button", { name: /^(Monter|Descendre)/ })).toHaveCount(0);
      expect(await auditUi(page, { scope: ".pw-layout-editor", touchMin: touch ? 40 : undefined })).toEqual([]);

      const before = await rows(page);
      const [first, , third] = before;
      const grip = editor.locator(`li[data-tab="${first}"] .pw-layout-grip`);
      const target = await center(editor.locator(`li[data-tab="${third}"]`));
      const start = await center(grip);
      const goal = { x: start.x, y: target.y + 6 };

      if (touch) {
        // A quick swipe on the row's name scrolls, it does not lift the row.
        const swipe = await center(editor.locator(`li[data-tab="${first}"] strong`));
        await touchDrag(page, swipe, { x: swipe.x, y: goal.y }, { hold: 0 });
        await expect(editor.locator(".is-placeholder")).toHaveCount(0);
        expect(await rows(page)).toEqual(before);
        // By finger the whole row lifts, not only the small grip: press the tab name.
        const name = await center(editor.locator(`li[data-tab="${first}"] strong`));
        await touchDrag(page, name, { x: name.x, y: goal.y }, { afterHold: () => sendPointerCancel(page), cancel: true });
      } else {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        for (let step = 1; step <= 8; step++) await page.mouse.move(start.x, start.y + ((goal.y - start.y) * step) / 8);
        // Live placeholder in the target slot and a ghost under the pointer while dragging.
        await expect(editor.locator("li.is-placeholder")).toHaveAttribute("data-tab", first);
        await expect(page.locator(".pw-layout-ghost")).toBeVisible();
        // The DOM keeps its order mid-drag; the placeholder slides to its target slot.
        expect(await rows(page)).toEqual(before);
        await expect.poll(() => editor.locator("li.is-placeholder").evaluate((li) => getComputedStyle(li).transform)).not.toBe("none");
        await page.screenshot({ path: shotPath(`layout-drag-${name}-${theme}.png`) });
        await page.mouse.up();
      }
      await expect(page.locator(".pw-layout-ghost")).toHaveCount(0);
      const after = await rows(page);
      expect(after.indexOf(first)).toBe(2);
      await expect(page.locator(".pw-layout-live")).toContainText("déposé");
      // The tab bar follows the new order.
      const labels = await tabNames(page);
      const shownRows = await page.locator(".pw-layout-editor li[data-tab]:not(.is-off) .pw-layout-row > strong").allInnerTexts();
      expect(labels).toEqual(shownRows);
      expect(labels[0]).not.toMatch(/Vue d.ensemble/);

      await page.screenshot({ path: shotPath(`layout-editor-${name}-${theme}.png`) });
      // .pw-head-actions: light ghost buttons share the UA grey (240,240,240), flagged "sans style" since before this change.
      // The dropped row settles with a short transform transition; measure after it ends.
      await page.waitForFunction(() => (document.querySelector(".pw-layout-editor")?.getAnimations({ subtree: true }) || []).every((animation) => animation.playState !== "running"));
      expect(await auditUi(page, { scope: ".pw-workspace", ignore: [".pw-tabs-frame", ".pw-tabs", ".pw-head-actions"], touchMin: touch ? 40 : undefined })).toEqual([]);

      // Tapping a tab leaves the mode.
      await tabs.locator("button:not(.pw-tabs-organize)").first().click();
      await expect(editor).toHaveCount(0);
      await expect(organize).toHaveAttribute("aria-pressed", "false");
      await expect(tabs.locator("button[aria-pressed=true]")).toHaveCount(1);

      // The order is kept once the editor is reopened.
      await organize.click();
      expect(await rows(page)).toEqual(after);
    });
  });
}

test("by finger, the handle lifts the row immediately", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", CDP_ONLY);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await open(page, "noyau");
  await page.locator(".pw-tabs-organize").click();
  const editor = page.locator(".pw-layout-editor");
  const before = await rows(page);
  const start = await center(editor.locator(`li[data-tab="${before[0]}"] .pw-layout-grip`));
  const target = await center(editor.locator(`li[data-tab="${before[2]}"]`));
  const cdp = await context.newCDPSession(page);
  const point = (y) => [{ x: start.x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(start.y) });
  for (let step = 1; step <= 10; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(start.y + ((target.y + 6 - start.y) * step) / 10) });
    await page.waitForTimeout(TOUCH_MOVE_INTERVAL_MS);
  }
  // While the finger moves, the list keeps its DOM order: the rows slide, the touched node never moves.
  expect(await rows(page)).toEqual(before);
  await expect(editor.locator("li.is-placeholder")).toHaveAttribute("data-tab", before[0]);
  await expect.poll(() => editor.locator("li.is-placeholder").evaluate((li) => getComputedStyle(li).transform)).not.toBe("none");
  await page.screenshot({ path: shotPath("layout-drag-grip-touch.png") });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(async () => (await rows(page)).indexOf(before[0])).toBe(2);
  await context.close();
});

test("reorder tabs with the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, "noyau");
  await page.locator(".pw-tabs-organize").click();
  const editor = page.locator(".pw-layout-editor");
  const before = await rows(page);
  const grip = editor.locator(`li[data-tab="${before[0]}"] .pw-layout-grip`);
  await grip.focus();
  await page.keyboard.press("Space");
  await expect(page.locator(".pw-layout-live")).toContainText("soulevé");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".pw-layout-live")).toContainText("position 2 sur");
  // Escape cancels the move but keeps the editor open.
  await page.keyboard.press("Escape");
  expect(await rows(page)).toEqual(before);
  await expect(editor).toBeVisible();

  await grip.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(grip).toBeFocused();
  await page.keyboard.press("Space");
  expect((await rows(page)).indexOf(before[0])).toBe(2);
  await expect(page.locator(".pw-layout-live")).toContainText("déposé");

  // Escape with nothing lifted leaves the mode, like "Terminé".
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await page.locator(".pw-tabs-organize").click();
  await editor.getByRole("button", { name: "Terminé" }).click();
  await expect(editor).toHaveCount(0);
});
