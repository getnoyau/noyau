// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

// Row swipe by finger (phone): Tâches, Fils, notifications. Real touch gestures via CDP.
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const shots = process.env.MOBILE_CAPTURE;

async function touch(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
  return {
    // Swipes horizontally from (x, y) by dx pixels, in `steps` steps spaced `pause` ms apart; hold: keeps the finger down.
    async swipe(x, y, dx, { steps = 12, pause = 16, hold = false } = {}) {
      await send("touchStart", [[x, y]]);
      for (let i = 1; i <= steps; i += 1) { await send("touchMove", [[x + (dx * i) / steps, y + i * 0.3]]); await page.waitForTimeout(pause); }
      if (!hold) await send("touchEnd", []);
    },
    end: () => send("touchEnd", []),
  };
}
const center = async (locator) => { const box = await locator.boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }; };

test("Tâches: swipe right completes, left deletes with Annuler, the left edge is left to iOS back", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("noyau:demo", "1"); window.__vibrations = 0; navigator.vibrate = () => { window.__vibrations += 1; return true; }; });
  await page.goto("/?demo=1&view=todos");
  await page.getByRole("button", { name: /^Toutes les tâches/ }).click();
  await page.getByRole("button", { name: "Classique" }).click();
  const rows = page.locator(".todo-list .todo-swipe");
  await expect(rows.first()).toBeVisible();
  const finger = await touch(page);
  const idOf = (row) => row.locator("article").getAttribute("data-todo-id");

  // Finger held past the threshold: colored and announced action, with haptic feedback.
  const first = rows.first(); const firstId = await idOf(first);
  let { x, y } = await center(first);
  await finger.swipe(x - 60, y, 200, { hold: true });
  await expect(first).toHaveAttribute("data-armed", "");
  await expect(first.locator(".ny-swipe-leading")).toContainText("Terminer");
  expect(await page.evaluate(() => window.__vibrations)).toBeGreaterThan(0);
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-taches-terminer.png` });
  await finger.end();
  await expect(page.locator(`.todo-list article[data-todo-id="${firstId}"]:not(.completed)`)).toHaveCount(0);

  // Small slow swipe: the row snaps back, nothing changes.
  const second = rows.first(); const secondId = await idOf(second);
  ({ x, y } = await center(second));
  await finger.swipe(x, y, -50, { steps: 10, pause: 40 });
  await expect(second).not.toHaveAttribute("data-swipe", /./);
  await expect(page.locator(`.todo-list article[data-todo-id="${secondId}"]`)).toHaveCount(1);
  await expect(page.locator(".ny-undo-toast")).toHaveCount(0);

  // Start at the left edge: ignored by the row (iOS back gesture).
  ({ y } = await center(second));
  await finger.swipe(8, y, 220);
  await expect(page.locator(`.todo-list article[data-todo-id="${secondId}"]`)).toHaveCount(1);
  await expect(page.locator(".ny-undo-toast")).toHaveCount(0);

  // Swipe left: the task leaves, the toast offers Annuler, and Annuler brings it back.
  ({ x, y } = await center(second));
  await finger.swipe(x + 60, y, -220, { hold: true });
  await expect(second.locator(".ny-swipe-trailing")).toContainText("Supprimer");
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-taches-supprimer.png` });
  await finger.end();
  const toast = page.locator(".ny-undo-toast");
  await expect(toast).toContainText("Tâche supprimée");
  await expect(page.locator(`.todo-list article[data-todo-id="${secondId}"]`)).toHaveCount(0);
  await toast.getByRole("button", { name: "Annuler" }).click();
  await expect(page.locator(`.todo-list article[data-todo-id="${secondId}"]`)).toHaveCount(1);

  // Without Annuler: the deletion goes through after 5 s and sticks.
  const third = page.locator(`.todo-list .todo-swipe:has(article[data-todo-id="${secondId}"])`);
  ({ x, y } = await center(third));
  await finger.swipe(x + 60, y, -240, { steps: 6 });
  await expect(toast).toBeVisible();
  await expect(toast).toHaveCount(0, { timeout: 7000 });
  await expect(page.locator(`.todo-list article[data-todo-id="${secondId}"]`)).toHaveCount(0);

  // Deletion stays in the row menu.
  await expect(page.locator(".todo-list .todo-card-delete").first()).toBeAttached();
});

test("Fils: swipe right pins, left settles with Annuler; vertical scrolling opens nothing", async ({ page }) => {
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: /^(Fils|Agents|Threads)( ·.*)?$/ }).first().click();
  const rows = page.locator(".ny-m-thread-swipe");
  await expect(rows.first()).toBeVisible();
  const finger = await touch(page);
  // First thread not yet pinned (the demo already pins one).
  const row = page.locator('.ny-m-thread-swipe:has(.ny-swipe-leading > span:text-is("Épingler"))').first();
  const id = await row.locator(".ny-m-thread").getAttribute("data-thread-id");
  let { x, y } = await center(row);

  await finger.swipe(x - 80, y, 220, { hold: true });
  await expect(row.locator(".ny-swipe-leading")).toContainText("Épingler");
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-fils-epingler.png` });
  await finger.end();
  await expect(page.locator(".ny-undo-toast")).toContainText("Fil épinglé");
  // The click following the gesture does not open the thread.
  await expect(page.locator(".terminal-page")).toHaveCount(0);
  const pinned = page.locator(`.ny-m-thread-swipe:has([data-thread-id="${id}"])`);
  await expect(pinned.locator(".ny-swipe-leading")).toHaveCount(1);
  await expect.poll(() => pinned.locator(".ny-swipe-leading").textContent()).toContain("Désépingler");

  // Pinned: no Régler action on swipe (founder's request, it stays in the menu).
  await expect(pinned.locator(".ny-swipe-trailing")).toHaveCount(0);
  const loose = page.locator('.ny-m-thread-swipe:has(.ny-swipe-leading > span:text-is("Épingler")):has(.ny-swipe-trailing)').first();
  const looseId = await loose.locator(".ny-m-thread").getAttribute("data-thread-id");
  const settle = page.locator(`.ny-m-thread-swipe:has([data-thread-id="${looseId}"])`).first();
  ({ x, y } = await center(settle));
  await finger.swipe(x + 80, y, -230, { hold: true });
  await expect(settle.locator(".ny-swipe-trailing")).toContainText("Régler");
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-fils-regler.png` });
  await finger.end();
  const toast = page.locator(".ny-undo-toast");
  await expect(toast).toContainText("Fil réglé");
  await toast.getByRole("button", { name: "Annuler" }).click();
  await expect(page.locator('.ny-undo-toast:has-text("Fil réglé")')).toHaveCount(0);
  await expect.poll(() => settle.locator(".ny-swipe-trailing").textContent()).toBe("Régler");

  // A vertical gesture leaves the row in place.
  const other = rows.nth(1);
  ({ x, y } = await center(other));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i += 1) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + i * 2, y: y - i * 12 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(other).not.toHaveAttribute("data-swiping", /.*/);
  await expect(other.locator(".ny-swipe-content")).not.toHaveAttribute("style", /translate3d\((?!0)/);
});

test("Notifications: swipe left marks as read, then removes a read notification", async ({ page }) => {
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: /^Notifications/ }).first().click();
  const sheet = page.locator(".nyc-panel");
  const items = sheet.locator(".nyc-swipe");
  await expect(items).toHaveCount(3);
  await expect(sheet.locator(".nyc-item-unread")).toHaveCount(2);
  const finger = await touch(page);

  const first = items.first();
  let { x, y } = await center(first);
  await finger.swipe(x + 60, y, -200, { hold: true });
  await expect(first.locator(".ny-swipe-trailing")).toContainText("Marquer comme lu");
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-notifications-lu.png` });
  await finger.end();
  await expect(sheet.locator(".nyc-item-unread")).toHaveCount(1);
  await expect(items).toHaveCount(3);

  const read = items.last();
  await expect(read.locator(".ny-swipe-trailing")).toContainText("Retirer");
  ({ x, y } = await center(read));
  await finger.swipe(x + 60, y, -220);
  await expect(items).toHaveCount(2);
  await expect(sheet).toBeVisible();
});

test("mouse: no swipe, a click stays a click", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1&view=todos");
  await page.getByRole("button", { name: /^Toutes les tâches/ }).click();
  const row = page.locator(".todo-board-swipe").first();
  await expect(row).toBeVisible();
  const { x, y } = await center(row);
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 200, y, { steps: 10 }); await page.mouse.up();
  await expect(row).not.toHaveAttribute("data-swipe", /./);
  await expect(page.locator(".ny-undo-toast")).toHaveCount(0);
  await context.close();
});

test("Kanban: swiping a card left deletes it with Annuler", async ({ page }) => {
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1&view=todos");
  await page.getByRole("button", { name: /^Toutes les tâches/ }).click();
  const cards = page.locator(".todo-board-swipe");
  await expect(cards.first()).toBeVisible();
  const count = await cards.count();
  const finger = await touch(page);
  const { x, y } = await center(cards.first());
  await finger.swipe(x + 60, y, -220, { hold: true });
  await expect(cards.first().locator(".ny-swipe-trailing")).toContainText("Supprimer");
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-kanban-supprimer.png` });
  await finger.end();
  await expect(cards).toHaveCount(count - 1);
  await page.locator(".ny-undo-toast").getByRole("button", { name: "Annuler" }).click();
  await expect(cards).toHaveCount(count);
  // No handle on phone: a card held still moves, swiping no longer deletes it.
  const text = await cards.first().locator(".todo-card-text").boundingBox();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: text.x + 40, y: text.y + 8 }] });
  await expect(cards.first().locator(".todo-board-card")).toHaveClass(/dragging/);
  for (let i = 1; i <= 6; i += 1) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: text.x + 40 - (200 * i) / 6, y: text.y + 8 }] });
  await expect(cards.first()).not.toHaveAttribute("data-swipe", /./);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.locator(".ny-undo-toast")).toHaveCount(0);
  await expect(cards).toHaveCount(count);
});
