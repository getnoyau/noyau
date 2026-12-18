// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, webkit, devices } from "@playwright/test";
import { CDP_ONLY } from "./helpers/touch.mjs";
import { readFileSync } from "node:fs";
import { auditUi } from "./ui-audit.mjs";

// Allow the board to settle before subsequent checks.
const BOARD_LOAD_WAIT_MS = 300;
// Allow the overview to settle before subsequent checks.
const OVERVIEW_LOAD_WAIT_MS = 300;
// Hold past the drag activation threshold.
const LONG_PRESS_HOLD_MS = 650;
// Move before the drag activation threshold.
const EARLY_MOVE_DELAY_MS = 100;
// Observe whether the early move prevents dragging.
const CANCELLED_DRAG_OBSERVATION_MS = 600;

// Tasks on a phone: one toolbar row, rare actions in « Options », cards without handle or trash, clean 3-line titles.
// ?demo=heavy: the Atlas project has long titles, priorities, unread comments and subfolders.
test.use({ serviceWorkers: "block" });

const open = async (browser, { width, height = 844, theme = "noyau", lang = "fr", device = null }) => {
  const phone = width < 760;
  const viewport = device ? {} : { viewport: { width, height }, isMobile: phone, hasTouch: phone };
  const context = await browser.newContext({ ...device, ...viewport, locale: lang === "en" ? "en-US" : "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(({ theme, lang, touch }) => {
    localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:demo", "heavy");
    localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
    // Touch tests aim at the first card: the Atlas Tickets suggestion would push it below the fold.
    if (touch) localStorage.setItem("noyau:tickets-suggest-dismissed:atlas", "1");
  }, { theme, lang, touch: Boolean(device) });
  await page.goto("/?demo=heavy&view=todos");
  await page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first().click();
  await page.locator(".todo-board-card").first().waitFor();
  await page.waitForTimeout(BOARD_LOAD_WAIT_MS);
  return { context, page };
};

// The *N reference, unread and comment pills keep a 22 px drawing; their touch area is 40 px (::before, design/todo-board.css, views/todos-view.css).
const IGNORE = [".todo-ref-pill", ".todo-unread-pill", ".todo-comments-trigger"];
const longCard = (page) => page.locator(".todo-board-card").filter({ has: page.locator(".todo-text-preview", { hasText: "Refonte complète" }) }).first();

for (const item of [{ width: 390, theme: "noyau", lang: "fr" }, { width: 390, theme: "light", lang: "en" }, { width: 1280, height: 900, theme: "noyau", lang: "fr" }, { width: 1280, height: 900, theme: "light", lang: "en" }]) {
  test(`tasks audit ${item.width} px, ${item.theme}, ${item.lang}`, async ({ browser }) => {
    const { context, page } = await open(browser, item);
    const touchMin = item.width < 760 ? 40 : 24;
    expect(await auditUi(page, { scope: ".todos-page", touchMin, ignore: IGNORE })).toEqual([]);
    await page.locator(".todo-command-more > summary").click();
    await expect(page.locator(".todo-command-panel")).toBeVisible();
    expect(await auditUi(page, { scope: ".todo-command-panel", touchMin })).toEqual([]);
    await context.close();
  });
}

// Folders overview: long project names ellipsize, cards and their unread badges stay inside the screen.
const overview = async (browser, item) => {
  const context = await browser.newContext({ ...(item.device || { viewport: { width: item.width, height: 844 }, isMobile: true, hasTouch: true }), locale: "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript((theme) => {
    localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "heavy");
    localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
  }, item.theme);
  await page.goto("/?demo=heavy&view=todos");
  await page.locator(".todo-folder-card").nth(8).waitFor();
  await page.waitForTimeout(OVERVIEW_LOAD_WAIT_MS);
  return { context, page };
};
const checkOverview = async (page) => {
  const layout = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth - innerWidth,
    cards: [...document.querySelectorAll(".todo-folder-card")].filter((card) => card.getBoundingClientRect().right > innerWidth - 15).length,
    badges: [...document.querySelectorAll(".todo-folder-card .todo-unread-badge")].filter((badge) => {
      const box = badge.getBoundingClientRect(), name = badge.closest(".todo-folder-name").getBoundingClientRect();
      return !box.width || box.right > name.right + 1;
    }).length,
  }));
  expect(layout).toEqual({ page: 0, cards: 0, badges: 0 });
  expect(await auditUi(page, { scope: ".todos-page", touchMin: 40 })).toEqual([]);
  // The empty space beside the subfolder pills still opens the folder.
  const pills = await page.locator(".todo-folder-card", { hasText: "Atlas" }).locator(".todo-folder-subpills").boundingBox();
  await page.mouse.click(pills.x + pills.width - 30, pills.y + pills.height - 4);
  await page.locator(".todo-board-card").first().waitFor();
};
for (const item of [{ width: 375, theme: "noyau" }, { width: 375, theme: "light" }, { width: 390, theme: "noyau" }, { width: 390, theme: "light" }]) {
  test(`folders overview ${item.width} px, ${item.theme}`, async ({ browser }) => {
    const { context, page } = await overview(browser, item);
    await checkOverview(page);
    await context.close();
  });
}

test("phone: one toolbar row, actions moved into Options, calm cards", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 390 });
  const bar = await page.evaluate(() => {
    const top = (sel) => document.querySelector(sel)?.getBoundingClientRect();
    const views = top(".todos-hero .todo-view-switcher"), options = top(".todos-hero .todo-command-more > summary");
    return { sameRow: Math.abs(views.top + views.height / 2 - (options.top + options.height / 2)) < 2, labels: [...document.querySelectorAll(".todos-hero .todo-view-label")].filter((el) => el.offsetWidth).length };
  });
  expect(bar).toEqual({ sameRow: true, labels: 0 });
  await expect(page.getByRole("button", { name: "Kanban" })).toBeVisible();

  // Nothing crowded: no checkbox inside a chip, no « Tout lu » / « + Zone » next to the counts, no handle or trash on cards.
  for (const sel of [".todo-subfolder-read-btn", ".todo-subfolder-edit-btn", ".todo-subfolder-add-btn", ".todo-board-toolbar .todo-mark-seen-btn", ".todo-board-toolbar .todo-add-column-btn", ".todo-board-drag-handle", ".todo-board-card .todo-card-delete"]) {
    await expect(page.locator(sel).first()).toBeHidden();
  }
  expect(await page.locator(".todo-subfolder-tab").first().innerText()).toMatch(/^\s*Tout \(\d+\)$/);
  await expect(page.locator(".todo-board-toolbar small")).toContainText("non lus");

  // Long title: three whole lines then an ellipsis, never half a line.
  const title = await longCard(page).evaluate((card) => {
    const field = card.querySelector(".todo-text-input"), preview = card.querySelector(".todo-text-preview");
    const style = getComputedStyle(field), line = parseFloat(style.lineHeight);
    const inner = field.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    return { lines: inner / line, clamped: preview.scrollHeight > preview.clientHeight + 1, clamp: getComputedStyle(preview).webkitLineClamp };
  });
  expect(title.lines).toBeCloseTo(3, 1);
  expect(title).toMatchObject({ clamped: true, clamp: "3" });

  // Options gathers the moved actions.
  await page.locator(".todos-hero .todo-command-more > summary").click();
  const panel = page.locator(".todo-command-panel");
  await expect(panel.getByRole("button", { name: /Tout marquer comme lu \(3\)/ })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Ajouter une zone" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Nouveau sous-dossier" })).toBeVisible();
  await panel.getByRole("button", { name: /Tout marquer comme lu/ }).click();
  await expect(panel).toBeHidden();
  await expect(page.locator(".todo-subfolder-tab", { hasText: "Non lus" })).toHaveText(/Non lus \(0\)/);

  // A selected subfolder can be renamed or deleted from Options.
  await page.locator(".todo-subfolder-tab", { hasText: "Paiement et facturation" }).click();
  await page.locator(".todos-hero .todo-command-more > summary").click();
  await expect(panel.getByRole("button", { name: "Renommer « Paiement et facturation »" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Supprimer « Paiement et facturation »" })).toBeVisible();
  await context.close();
});

test("phone: add row is one full-width field with an avatar picker and + once typed", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 390 });
  const form = page.locator(".todo-add");
  const input = form.locator("input");
  expect((await input.boundingBox()).width).toBeGreaterThan(260);
  // The demo profile has a photo; its initials show only until the fresh profile list arrives.
  await expect(form.locator(".todo-add-avatar:has(img.ny-avatar-photo), .todo-add-avatar:text-is('AD')")).toBeVisible();
  await expect(form.getByRole("combobox", { name: "Attribution de la tâche" })).toBeAttached();
  await expect(form.getByRole("button", { name: "Ajouter" })).toBeHidden();
  await input.fill("Tester le paiement sur Android");
  await expect(form.getByRole("button", { name: "Ajouter" })).toBeVisible();
  expect(await auditUi(page, { scope: ".todo-add", touchMin: 40 })).toEqual([]);
  await form.getByRole("button", { name: "Ajouter" }).click();
  await expect(page.locator(".todo-text-preview", { hasText: "Tester le paiement sur Android" })).toBeVisible();
  await expect(form.getByRole("button", { name: "Ajouter" })).toBeHidden();
  await context.close();
});

test("phone: delete from the card menu, move by holding the card", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", CDP_ONLY);
  const { context, page } = await open(browser, { width: 390 });
  const card = longCard(page);
  const text = await card.locator(".todo-text-preview").textContent();
  await card.locator(".todo-card-menu-trigger, .todo-card-menu > summary").first().click();
  await page.getByRole("button", { name: "Supprimer la tâche" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Supprimer", exact: true }).click();
  await expect(page.locator(".todo-text-preview", { hasText: text })).toHaveCount(0);

  // Hold still, then carry the card onto the « À valider » zone pill.
  await page.locator(".todo-mobile-zones").scrollIntoViewIfNeeded();
  const target = page.locator('.todo-board-column[data-mobile-selected="true"] .todo-board-card').first();
  const moved = await target.locator(".todo-text-preview").textContent();
  await expect(target).toBeInViewport();
  const from = await target.locator(".todo-card-text").boundingBox();
  const pill = await page.locator(".todo-mobile-zones button").nth(1).boundingBox();
  const cdp = await context.newCDPSession(page);
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const start = { x: from.x + 40, y: from.y + 8 };
  await touch("touchStart", start.x, start.y);
  await page.waitForTimeout(LONG_PRESS_HOLD_MS);
  await expect(target).toHaveClass(/dragging/);
  const scrolled = () => page.evaluate(() => [...document.querySelectorAll("*")].reduce((sum, el) => sum + el.scrollTop, window.scrollY));
  const scroll = await scrolled();
  for (let step = 1; step <= 8; step += 1) await touch("touchMove", start.x + (pill.x + pill.width / 2 - start.x) * step / 8, start.y + (pill.y + pill.height / 2 - start.y) * step / 8);
  expect(await scrolled()).toBe(scroll);
  await touch("touchEnd");
  await expect(page.locator(".todo-board-card.dragging")).toHaveCount(0);
  await page.locator(".todo-mobile-zones button").nth(1).click();
  await expect(page.locator('.todo-board-column[data-mobile-selected="true"] .todo-text-preview').filter({ hasText: new RegExp(`^${moved.replace(/[()]/g, "\\$&")}$`) })).toBeVisible();
  await expect(page.locator(".todo-board-card.dragging")).toHaveCount(0);
  await context.close();
});

test("desktop keeps the full controls", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1280, height: 900 });
  await expect(page.locator(".todos-hero .todo-view-label").first()).toBeVisible();
  await expect(page.locator(".todo-board-drag-handle").first()).toBeVisible();
  await expect(page.locator(".todo-subfolder-read-btn")).toBeVisible();
  await expect(page.locator(".todo-board-toolbar .todo-add-column-btn")).toBeVisible();
  await expect(page.locator(".todo-add").getByRole("button", { name: "Ajouter" })).toBeVisible();
  await expect(page.locator(".todo-add-avatar")).toBeHidden();
  await expect(page.locator(".todo-text-preview").first()).toBeHidden();
  await page.locator(".todos-hero .todo-command-more > summary").click();
  await expect(page.locator(".todo-command-phone")).toBeHidden();
  await context.close();
});

// WebKit with iPhone emulation: Playwright has no touch-move there, so the gestures are replayed as touch pointer events
// (what Safari sends); native behaviour (no loupe, no callout, page still scrolls) is checked through the styles that drive it.
test.describe("iPhone, WebKit", () => {
  // WebKit loads the dev build slowly, the first page can take 20 s.
  test.describe.configure({ timeout: 180_000 });
  let browser;
  test.beforeAll(async () => { browser = await webkit.launch(); });
  test.afterAll(async () => { await browser?.close(); });
  // Playwright's WebKit on Linux has no isMobile (pages never settle); the rest of the iPhone profile applies.
  const iphone = () => open(browser, { width: 393, device: { ...devices["iPhone 15"], isMobile: false } });
  const finger = (page) => ({
    send: (type, x, y, selector = null) => page.evaluate(({ type, x, y, selector }) => {
      const target = selector ? document.querySelector(selector) : document.elementFromPoint(x, y);
      const event = new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 11, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1 });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    }, { type, x, y, selector }),
    // A cancelable touchmove that is not prevented lets Safari scroll the page.
    blocksScroll: () => page.evaluate(() => {
      const event = new Event("touchmove", { bubbles: true, cancelable: true });
      document.querySelector(".todo-board-card").dispatchEvent(event);
      return event.defaultPrevented;
    }),
    contextMenuBlocked: (x, y) => page.evaluate(({ x, y }) => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y });
      document.elementFromPoint(x, y).dispatchEvent(event);
      return event.defaultPrevented;
    }, { x, y }),
  });
  const firstCard = (page) => page.locator('.todo-board-column[data-mobile-selected="true"] .todo-board-card').first();
  const grip = async (card) => { const box = await card.locator(".todo-card-text").boundingBox(); return { x: box.x + 40, y: box.y + 8 }; };

  test("cards: no selection or callout, the list still scrolls, a tap opens the title", async () => {
    const { context, page } = await iphone();
    const card = firstCard(page);
    const styles = await card.evaluate((node) => {
      const preview = node.querySelector(".todo-text-preview"), swipe = node.closest(".ny-swipe");
      const style = (el) => getComputedStyle(el);
      return { select: style(node).webkitUserSelect, previewSelect: style(preview).webkitUserSelect, previewEvents: style(preview).pointerEvents, touchAction: style(swipe).touchAction };
    });
    // -webkit-touch-callout exists only in iOS Safari (desktop WebKit drops it), so its rule is checked in the source.
    expect(readFileSync(new URL("../apps/web/src/views/todos-view.css", import.meta.url), "utf8")).toMatch(/\.todo-board-card \{[^}]*-webkit-touch-callout: none/);
    expect(styles).toEqual({ select: "none", previewSelect: "none", previewEvents: "auto", touchAction: "pan-y" });
    const f = finger(page);
    expect(await f.blocksScroll()).toBe(false);
    // A finger that moves before 450 ms is a scroll: nothing is picked up and scrolling stays free.
    const { x, y } = await grip(card);
    await f.send("pointerdown", x, y);
    await page.waitForTimeout(EARLY_MOVE_DELAY_MS);
    await f.send("pointermove", x, y + 30);
    await page.waitForTimeout(CANCELLED_DRAG_OBSERVATION_MS);
    await expect(card).not.toHaveClass(/dragging/);
    expect(await f.blocksScroll()).toBe(false);
    await f.send("pointerup", x, y + 30);
    // Real scrolling with a finger flick.
    const before = await page.evaluate(() => window.scrollY);
    await page.mouse.wheel(0, 400);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
    await page.evaluate(() => window.scrollTo(0, 0));
    // A tap on the title opens the field.
    await card.locator(".todo-text-preview").tap();
    await expect(card.locator(".todo-text-input")).toBeFocused();
    await expect(card.locator(".todo-text-preview")).toBeHidden();
    await context.close();
  });

  test("holding a card picks it up, blocks scroll and the context menu, and drops it on a zone", async () => {
    const { context, page } = await iphone();
    await page.locator(".todo-mobile-zones").scrollIntoViewIfNeeded();
    const card = firstCard(page);
    const moved = (await card.locator(".todo-text-preview").textContent()).trim();
    const { x, y } = await grip(card);
    const f = finger(page);
    await f.send("pointerdown", x, y);
    await page.waitForTimeout(LONG_PRESS_HOLD_MS);
    await expect(card).toHaveClass(/dragging/);
    expect(await f.blocksScroll()).toBe(true);
    expect(await f.contextMenuBlocked(x, y)).toBe(true);
    const pill = await page.locator(".todo-mobile-zones button").nth(1).boundingBox();
    const to = { x: pill.x + pill.width / 2, y: pill.y + pill.height / 2 };
    await f.send("pointermove", to.x, to.y, ".todo-board-card.dragging");
    await f.send("pointerup", to.x, to.y, ".todo-board-card.dragging");
    await expect(page.locator(".todo-board-card.dragging")).toHaveCount(0);
    expect(await f.blocksScroll()).toBe(false);
    await page.locator(".todo-mobile-zones button").nth(1).click();
    await expect(page.locator('.todo-board-column[data-mobile-selected="true"] .todo-text-preview').filter({ hasText: moved })).toBeVisible();
    await expect(page.locator(".todo-text-input:focus")).toHaveCount(0);
    await context.close();
  });

  test("folders overview fits the screen", async () => {
    const { context, page } = await overview(browser, { theme: "noyau", device: { ...devices["iPhone 15"], isMobile: false } });
    await checkOverview(page);
    await context.close();
  });

  test("swiping a card left deletes it with Annuler", async () => {
    const { context, page } = await iphone();
    const cards = page.locator('.todo-board-column[data-mobile-selected="true"] .todo-board-swipe');
    const count = await cards.count();
    const box = await cards.first().boundingBox();
    const y = box.y + box.height / 2, x = box.x + box.width / 2 + 60;
    const f = finger(page);
    await f.send("pointerdown", x, y);
    for (let i = 1; i <= 12; i += 1) await f.send("pointermove", x - (220 * i) / 12, y + i * 0.3, ".todo-board-swipe");
    await expect(cards.first()).toHaveAttribute("data-armed", "");
    await expect(cards.first().locator(".ny-swipe-trailing")).toContainText("Supprimer");
    await f.send("pointerup", x - 220, y, ".todo-board-swipe");
    await expect(cards).toHaveCount(count - 1);
    // The toast redraws its countdown every frame; slow WebKit never sees it « stable », so press it directly.
    await page.locator(".ny-undo-toast").getByRole("button", { name: "Annuler" }).dispatchEvent("click");
    await expect(cards).toHaveCount(count);
    await context.close();
  });
});
