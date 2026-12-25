// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { newDemoPage, openDemoView } from "./helpers/demo-views.mjs";
import { shotPath } from "./helpers/shots.mjs";

// The model must be reachable from a phone conversation at rest: no typing, no "+" first.
const KEYBOARD = 336;
const TOUCH = 44;
const AGENTS = [
  { engine: "claude", query: "session=demo-atlas-checkout", model: "Opus 5.6", next: "Sonnet 5.6" },
  { engine: "codex", query: "session=demo-helix-api", model: "GPT-5.5", next: "Default" },
];

const compose = (page) => page.locator(".terminal-page .agent-chat-compose");
const chip = (page) => compose(page).locator(".engine-chip");
const shoot = (page, name) => page.screenshot({ path: shotPath(`phone-model-${name}.png`, process.env.PHONE_MODEL_SHOTS), animations: "disabled" });

// Like iOS: the keyboard shrinks visualViewport only, innerHeight does not move, and it closes when the field loses the focus.
async function fakeKeyboard(page) {
  await page.addInitScript(() => {
    const fake = new EventTarget();
    let height = null;
    Object.assign(fake, { offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
    Object.defineProperty(fake, "width", { get: () => window.innerWidth });
    Object.defineProperty(fake, "height", { get: () => height ?? window.innerHeight });
    window.setKeyboard = (px) => { height = px ? window.innerHeight - px : null; fake.dispatchEvent(new Event("resize")); };
    document.addEventListener("focusout", (event) => { if (event.target.tagName === "TEXTAREA" && height) setTimeout(() => window.setKeyboard(0), 250); });
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
  });
}

// The menu sits between the top of the visible area and its pill, inside the screen.
async function expectMenuFits(page, menu, pill) {
  await expect.poll(async () => {
    const [box, anchor] = [await menu.boundingBox(), await pill.boundingBox()];
    const visible = await page.evaluate(() => ({ width: window.innerWidth, height: window.visualViewport.height }));
    return { top: box.y >= 0, abovePill: box.y + box.height <= anchor.y, near: anchor.y - box.y - box.height < 16, right: box.x >= 0 && box.x + box.width <= visible.width, aboveKeyboard: anchor.y + anchor.height <= visible.height };
  }).toEqual({ top: true, abovePill: true, near: true, right: true, aboveKeyboard: true });
}

async function expectTouchTargets(menu) {
  const small = await menu.locator("button, .ny-dropup-star").evaluateAll((items, min) => items.filter((item) => { const box = item.getBoundingClientRect(); return box.height < min - 0.5 || box.width < min - 0.5; }).map((item) => item.className), TOUCH);
  expect(small).toEqual([]);
}

for (const theme of ["noyau", "light"]) for (const { engine, query, model, next } of AGENTS) {
  test(`one tap from the resting composer opens the models (${engine}, ${theme})`, async ({ browser }) => {
    const page = await newDemoPage(browser, 390);
    await openDemoView(page, { view: { query }, width: 390, theme });
    await expect(compose(page)).toHaveClass(/ idle/);
    await expect(chip(page)).toBeVisible();
    await expect(chip(page)).toHaveText(model);
    const box = await chip(page).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(TOUCH);
    expect(box.width).toBeGreaterThanOrEqual(TOUCH);
    // Still one calm line: the other pills wait for the field to be used.
    await expect(compose(page).locator(".effort-pill")).toBeHidden();
    await expect(compose(page).locator(".permission-chip")).toBeHidden();
    const withChip = (await compose(page).boundingBox()).height;
    await chip(page).evaluate((item) => { item.parentElement.style.setProperty("display", "none", "important"); });
    expect((await compose(page).boundingBox()).height).toBe(withChip);
    await chip(page).evaluate((item) => { item.parentElement.style.removeProperty("display"); });
    await shoot(page, `${engine}-${theme}-rest`);
    expect(await auditUi(page, { scope: ".agent-chat-bottom", touchMin: 40 })).toEqual([]);

    await chip(page).tap();
    const menu = page.getByRole("menu", { name: "Model" });
    await expect(menu).toBeVisible();
    await expect(compose(page).locator("textarea")).not.toBeFocused();
    await expectMenuFits(page, menu, chip(page));
    await expectTouchTargets(menu);
    await shoot(page, `${engine}-${theme}-menu`);
    expect(await auditUi(page, { scope: ".ny-dropup", touchMin: 40 })).toEqual([]);

    await menu.getByRole("menuitemradio", { name: new RegExp(`^${next}`) }).tap();
    await expect(menu).toHaveCount(0);
    if (engine === "claude") await expect(chip(page)).toHaveText(next);
    await expect(compose(page)).toHaveClass(/ idle/);
    await page.context().close();
  });
}

for (const theme of ["noyau", "light"]) {
  test(`from the open keyboard, the model menu opens on screen and stays on its pill (${theme})`, async ({ browser }) => {
    const page = await newDemoPage(browser, 390);
    await fakeKeyboard(page);
    await openDemoView(page, { view: { query: AGENTS[0].query }, width: 390, theme });
    await compose(page).locator("textarea").tap();
    await page.evaluate((px) => window.setKeyboard(px), KEYBOARD);
    await expect(page.locator("html.ny-keyboard-open")).toHaveCount(1);
    // The whole name is readable, and its neighbours do not clip the pill.
    expect(await chip(page).locator("span").last().evaluate((label) => {
      const text = document.createRange();
      text.selectNodeContents(label);
      return text.getBoundingClientRect().width - label.getBoundingClientRect().width;
    })).toBeLessThanOrEqual(0.05);
    expect(await chip(page).evaluate((item) => item.getBoundingClientRect().right - item.parentElement.getBoundingClientRect().right)).toBeLessThanOrEqual(0.5);
    await shoot(page, `claude-${theme}-keyboard`);
    await chip(page).tap();
    const menu = page.getByRole("menu", { name: "Model" });
    await expect(menu).toBeVisible();
    // The focus moved into the menu, so the phone closes its keyboard: the composer keeps its shape, the menu follows.
    await expect.poll(() => page.evaluate(() => window.visualViewport.height === window.innerHeight)).toBe(true);
    await expect(page.locator("html.ny-keyboard-open")).toHaveCount(0);
    await expectTouchTargets(menu);
    await shoot(page, `claude-${theme}-keyboard-menu`);
    await expectMenuFits(page, menu, chip(page));
    await expect(compose(page)).not.toHaveClass(/ idle/);
    expect(await auditUi(page, { scope: ".ny-dropup", touchMin: 40 })).toEqual([]);
    await menu.getByRole("menuitemradio", { name: /^Haiku 5.5/ }).tap();
    await expect(chip(page)).toHaveText("Haiku 5.5");
    await page.context().close();
  });

  test(`desktop keeps its pills (${theme})`, async ({ browser }) => {
    const page = await newDemoPage(browser, 1280);
    await openDemoView(page, { view: { query: AGENTS[0].query }, width: 1280, theme });
    await expect(chip(page)).toBeVisible();
    await expect(compose(page).locator(".effort-pill")).toBeVisible();
    await chip(page).click();
    const menu = page.getByRole("menu", { name: "Model" });
    await expectMenuFits(page, menu, chip(page));
    await shoot(page, `desktop-${theme}-menu`);
    expect(await auditUi(page, { scope: ".agent-chat-bottom" })).toEqual([]);
    expect(await auditUi(page, { scope: ".ny-dropup" })).toEqual([]);
    await page.context().close();
  });
}

test("a narrow phone keeps the field, the model and the buttons on one line", async ({ browser }) => {
  const page = await newDemoPage(browser, 320);
  await openDemoView(page, { view: { query: AGENTS[0].query }, width: 320, theme: "noyau" });
  await expect(chip(page)).toBeVisible();
  expect((await compose(page).locator("textarea").boundingBox()).width).toBeGreaterThanOrEqual(80);
  await shoot(page, "narrow-rest");
  expect(await auditUi(page, { scope: ".agent-chat-bottom", touchMin: 36 })).toEqual([]);
  await page.context().close();
});
