// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";

// The page of each test: one box whose transition has just started.
async function startTransition(page, durationMs = 300) {
  await page.setContent(`<div id="box" style="width:50px;height:50px;opacity:0;transition:opacity ${durationMs}ms linear"></div>`);
  await page.evaluate(() => {
    const box = document.getElementById("box");
    getComputedStyle(box).opacity;
    box.style.opacity = "1";
  });
}

test("waitForAnimations ends with the transition even when its finished promise never settles", async ({ page }) => {
  await startTransition(page);
  await page.evaluate(() => Object.defineProperty(Animation.prototype, "finished", { get: () => new Promise(() => {}) }));
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(1);
  await waitForAnimations(page);
  expect(await page.evaluate(() => [document.getAnimations().length, getComputedStyle(document.getElementById("box")).opacity])).toEqual([0, "1"]);
});

test("waitForAnimations does not wait for an animation paused meanwhile", async ({ page }) => {
  await startTransition(page);
  await page.evaluate(() => setTimeout(() => document.getAnimations()[0].pause(), 50));
  await waitForAnimations(page);
  expect(await page.evaluate(() => document.getAnimations()[0].playState)).toBe("paused");
});

test("a locator limits the wait to its element, and to itself with subtree: false", async ({ page }) => {
  await startTransition(page, 2500);
  await page.evaluate(() => { document.body.insertAdjacentHTML("beforeend", '<p id="still">still</p>'); });
  const running = () => page.evaluate(() => document.getAnimations().length);
  await waitForAnimations(page.locator("#still"));
  await waitForAnimations(page.locator("body"), { subtree: false });
  expect(await running()).toBe(1);
  await waitForAnimations(page.locator("body"));
  expect(await running()).toBe(0);
});
