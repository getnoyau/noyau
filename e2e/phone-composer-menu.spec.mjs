// SPDX-License-Identifier: AGPL-3.0-only
// The "+" menu of the phone composer: every entry on half a screen, one icon line, modes that can be turned off in place.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

const TOUCH_PX = 44;
const WORDS = {
  en: { open: "More tools", sheet: "Message tools", 
    names: ["Attach text", "Mention an agent", "Tag a task", "Cite a pull request", "Queue for later", "Plan first", "Hand off to a new agent", "Set aside", "Markdown preview", "Configure toolbar"] },
  fr: { open: "Plus d’outils", sheet: "Outils du message", 
    names: ["Joindre un texte", "Mentionner un agent", "Taguer une tâche", "Citer une pull request", "Mettre en file d'attente pour plus tard", "Plan d'abord", "Confier à un nouvel agent", "Mettre de côté", "Aperçu Markdown", "Configurer la barre d'outils"] },
};

test.use({ serviceWorkers: "block", isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

async function openMenu(page, { lang = "en", theme = "light", camera = true, draft = "Check the orders page", beforeOpen = null } = {}) {
  await page.addInitScript((found) => {
    navigator.mediaDevices.enumerateDevices = async () => (found ? [{ kind: "videoinput" }] : []);
  }, camera);
  await seedDemo(page, { theme, lang });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  const field = page.locator(".agent-chat-compose textarea");
  await field.fill(draft);
  await beforeOpen?.();
  await page.getByRole("button", { name: WORDS[lang].open }).click();
  const sheet = page.getByRole("dialog", { name: WORDS[lang].sheet });
  await expect(sheet).toBeVisible();
  await waitForAnimations(page);
  return { sheet, field };
}

const boxes = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => { const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height, right: x + width }; }));
const spread = (values) => Math.max(...values) - Math.min(...values);

for (const [width, height] of [[390, 844], [320, 568], [402, 874]]) {
  for (const lang of ["en", "fr"]) for (const theme of ["noyau", "light"]) {
    test(`every entry, aligned and within reach, ${width}x${height} ${lang} ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { sheet } = await openMenu(page, { lang, theme });
      await page.screenshot({ path: shotPath(`phone-menu-${width}-${lang}-${theme}.png`) });
      for (const name of WORDS[lang].names) await expect(sheet.getByRole("button", { name, exact: true })).toBeAttached();
      await expect(sheet.locator("input[type=file]")).toHaveCount(3);

      expect(await auditUi(page, { scope: ".ny-cs-panel", touchMin: TOUCH_PX })).toEqual([]);
      for (const group of [".ny-cs-tile", ".ny-cs-link", ".ny-cs-row"]) {
        const found = await boxes(sheet.locator(group));
        expect(found.length, group).toBeGreaterThan(2);
        expect(spread(found.map((box) => box.height)), group).toBeLessThan(1);
        expect(spread(found.map((box) => box.width)), group).toBeLessThan(1);
        expect(found[0].height, group).toBeGreaterThanOrEqual(TOUCH_PX);
      }
      expect(spread((await boxes(sheet.locator(".ny-cs-row > svg"))).map((box) => box.x))).toBeLessThan(0.5);
      const cut = await sheet.locator("span, small").evaluateAll((nodes) => nodes.filter((node) => node.textContent && node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== "inline").map((node) => node.textContent));
      expect(cut).toEqual([]);
      const lines = await sheet.locator(".ny-cs-tile > span, .ny-cs-link > span:last-child, .ny-cs-draft button > span:last-child").evaluateAll((nodes) => nodes.filter((node) => node.offsetHeight > 22).map((node) => node.textContent));
      expect(lines, "labels on one line").toEqual([]);
      expect(await sheet.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(0);
      if (height >= 844) expect((await sheet.boundingBox()).height).toBeLessThanOrEqual(height / 2);
    });
  }
}

test("a mode that is on is shown and turned off in the same place", async ({ page }) => {
  const { sheet } = await openMenu(page);
  const plan = sheet.getByRole("button", { name: "Plan first", exact: true });
  await expect(plan).toHaveAttribute("aria-pressed", "false");
  await plan.click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole("button", { name: "More tools" }).click();
  await expect(plan).toHaveAttribute("aria-pressed", "true");
  await expect(plan.locator(".nyp-switch")).toHaveClass(/nyp-on/);
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath("phone-menu-plan-on.png") });
  expect(await auditUi(page, { scope: ".ny-cs-panel", touchMin: TOUCH_PX })).toEqual([]);
  await plan.click();
  await page.getByRole("button", { name: "More tools" }).click();
  await expect(plan).toHaveAttribute("aria-pressed", "false");
});

test("setting the draft aside says so without moving the sheet", async ({ page }) => {
  const { sheet } = await openMenu(page);
  const before = await sheet.boundingBox();
  await sheet.getByRole("button", { name: "Set aside", exact: true }).click();
  await expect(sheet.getByRole("status")).toBeVisible();
  await page.screenshot({ path: shotPath("phone-menu-set-aside.png") });
  expect((await sheet.boundingBox()).height).toBe(before.height);
  // Nothing left to send: Later waits for a message.
  await expect(sheet.getByRole("button", { name: "Queue for later" })).toBeDisabled();
});

test("entries that do not apply leave no hole", async ({ page }) => {
  const { sheet } = await openMenu(page, { camera: false, draft: "" });
  const panel = await sheet.boundingBox();
  const tiles = await boxes(sheet.locator(".ny-cs-tile"));
  expect(tiles).toHaveLength(3);
  expect(panel.x + panel.width - tiles.at(-1).right).toBeCloseTo(tiles[0].x - panel.x, 0);
  // Without a camera, Photo opens the library: pictures only, and no "capture", which would ask for the camera.
  const photo = sheet.locator("label", { hasText: /^Photo$/ }).locator("input");
  await expect(photo).toHaveAttribute("accept", "image/*");
  expect(await photo.evaluate((input) => [input.hasAttribute("capture"), input.multiple])).toEqual([false, true]);
  const chooser = page.waitForEvent("filechooser");
  await sheet.locator("label", { hasText: /^Photo$/ }).click();
  expect((await chooser).isMultiple()).toBe(true);
});

test("one agent and no repository: the cite line closes up", async ({ page }) => {
  const { sheet } = await openMenu(page);
  const hidden = await sheet.evaluate((node) => {
    const line = node.querySelector(".ny-cs-links"); const [first, , last] = line.children;
    const full = line.getBoundingClientRect().width; first.remove(); last.remove();
    return full - line.firstElementChild.getBoundingClientRect().width;
  });
  expect(hidden).toBeLessThan(1);
});

for (const [width, height, keyboard] of [[390, 844, 336], [320, 568, 253]]) {
  test(`with the keyboard up, every entry stays above it, ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    // Like iOS: only visualViewport shrinks.
    await page.addInitScript(({ width, height }) => {
      const view = new EventTarget();
      Object.assign(view, { width, height, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
      Object.defineProperty(window, "visualViewport", { configurable: true, get: () => view });
      window.raiseKeyboard = (px) => { view.height = height - px; view.dispatchEvent(new Event("resize")); };
    }, { width, height });
    const keyboardUp = page.locator("html.ny-keyboard-open");
    const { sheet, field } = await openMenu(page, { beforeOpen: async () => { await page.evaluate((px) => window.raiseKeyboard(px), keyboard); await expect(keyboardUp).toHaveCount(1); } });
    // "+" sends the keyboard away, and the sheet does not wait for it.
    await expect(field).not.toBeFocused();
    await expect(keyboardUp).toHaveCount(0);
    // A field takes the focus again while the sheet is open, as the search of the stash does.
    await field.evaluate((node) => node.focus());
    await expect(keyboardUp).toHaveCount(1);
    const box = await sheet.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height - keyboard + 1);
    await page.screenshot({ path: shotPath(`phone-menu-keyboard-${width}.png`) });
    const last = sheet.getByRole("button", { name: "Configure toolbar" });
    await last.scrollIntoViewIfNeeded();
    const end = await last.boundingBox();
    expect(end.y + end.height).toBeLessThanOrEqual(height - keyboard);
    await page.evaluate(() => window.raiseKeyboard(0));
    await expect.poll(async () => { const now = await sheet.boundingBox(); return Math.round(now.y + now.height); }).toBe(height);
  });
}

for (const way of ["tap outside", "swipe down", "Escape"]) {
  test(`${way} closes the menu and gives the focus back to +`, async ({ page }) => {
    const { sheet, field } = await openMenu(page);
    // The keyboard left with the field's focus: the sheet has the whole height.
    await expect(field).not.toBeFocused();
    const box = await sheet.boundingBox();
    if (way === "tap outside") await page.touchscreen.tap(195, 200);
    else if (way === "Escape") await page.keyboard.press("Escape");
    else {
      const cdp = await page.context().newCDPSession(page);
      const at = (y) => [{ x: 195, y }];
      // A short pull springs back.
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(box.y + 40) });
      for (const dy of [12, 24, 30]) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(box.y + 40 + dy) }); await page.waitForTimeout(60); }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect(sheet).toBeVisible();
      await expect.poll(async () => (await sheet.boundingBox()).y).toBe(box.y);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(box.y + 40) });
      for (const dy of [20, 60, 120, 160]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(box.y + 40 + dy) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await expect(sheet).toHaveCount(0);
    await expect(page.locator(".agent-chat-more-tools")).toBeFocused();
  });
}
