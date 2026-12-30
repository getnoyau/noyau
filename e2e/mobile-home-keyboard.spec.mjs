// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, devices } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { waitForAnimations, waitForStableBox } from "./helpers/settle.mjs";

// The layout follows the fake keyboard through script, not CSS animations.
const KEYBOARD_SETTLE_MS = 250;
// Let the scrolled list settle before measuring the last row.
const SCROLL_SETTLE_MS = 200;
// Let the window follow the fake keyboard before measuring it.
const WINDOW_KEYBOARD_SETTLE_MS = 450;
// Let the sheet or window finish opening before measuring it.
const SHEET_SETTLE_MS = 350;

// iPhone home (WebKit, simulated native shell): agent cards without a frame, « Demande à un agent » field above the
// keyboard (only visualViewport shrinks, like iOS), chips and Annuler touchable, « Nouveau » sheet, Agents view.
const { defaultBrowserType, ...iphone } = devices["iPhone 15"];
test.use({ ...iphone, browserName: "webkit", serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 } });

const KEYBOARD = 336;
const shots = process.env.MOBILE_CAPTURE;

async function open(page, theme) {
  await page.addInitScript(() => {
    window.CapacitorCustomPlatform = { name: "ios", plugins: {} };
    localStorage.setItem("noyau:demo", "1");
    const fake = new EventTarget();
    Object.assign(fake, { offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
    Object.defineProperty(fake, "width", { get: () => window.innerWidth });
    let height = null;
    Object.defineProperty(fake, "height", { get: () => height ?? window.innerHeight });
    window.__keyboard = (px) => { height = px ? window.innerHeight - px : null; fake.dispatchEvent(new Event("resize")); };
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
  });
  const base = test.info().project.use.baseURL.replace("127.0.0.1", "localhost");
  await page.goto(`${base}/?demo=1${theme === "light" ? "&theme=light" : ""}`);
  await expect(page.locator(".mobile-dashboard .ny-home-composer")).toBeVisible();
}

// What a finger would hit at the element's center: the element itself (or a child), not an overlay on top.
const reachable = (locator) => locator.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return Boolean(hit && el.contains(hit)); });

async function openKeyboard(page) {
  await page.locator(".ny-home-composer textarea").tap();
  await page.evaluate((px) => window.__keyboard(px), KEYBOARD);
  await expect(page.locator("html.ny-keyboard-open")).toHaveCount(1);
  await expect(page.locator(".ny-home-composer.open")).toBeVisible();
  await page.waitForTimeout(KEYBOARD_SETTLE_MS);
}

async function closeKeyboard(page) {
  await page.evaluate(() => window.__keyboard(0));
}

// Bottom of the home scrolled all the way: nothing stays under the field, the demo banner or the bar.
// bare: like a real server with default settings, no demo banner or sections after Quotas.
const homeBottom = (page, bare = false) => page.evaluate(async (bare) => {
  if (bare) {
    document.querySelector(".native-demo-bar")?.setAttribute("class", "e2e-hidden-demo-bar");
    document.querySelector(".e2e-hidden-demo-bar")?.style.setProperty("display", "none");
    document.querySelectorAll('.mobile-dashboard [data-tour="quotas"] ~ :not(.ny-home-composer):not(.ny-home-scrim)').forEach((el) => el.style.setProperty("display", "none"));
  }
  document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight;
  await new Promise((resolve) => setTimeout(resolve, 300));
  const top = Math.min(...[".ny-home-composer", ".native-demo-bar", ".ny-pill-bar"].map((sel) => document.querySelector(sel)).filter(Boolean).map((el) => el.getBoundingClientRect().top));
  const parts = [...document.querySelectorAll(".mobile-dashboard > *:not(.ny-home-composer):not(.ny-home-scrim), .ny-home-card")].filter((el) => el.offsetParent);
  return { top, last: Math.max(...parts.map((el) => el.getBoundingClientRect().bottom)), cards: [...document.querySelectorAll(".ny-home-card-line")].map((el) => el.textContent) };
}, bare);

for (const theme of ["noyau", "light"]) {
  test(`iPhone 390 home ${theme}: bottom of page clear (safe area 34), no creation prompt`, async ({ page }) => {
    await page.addInitScript(() => document.documentElement.style.setProperty("--ny-safe-bottom", "34px"));
    await open(page, theme);
    const { top, last, cards } = await homeBottom(page);
    expect(last, "last block above the field and the demo banner").toBeLessThanOrEqual(top);
    expect(cards.filter((line) => /^Créé par /.test(line))).toEqual([]);
    if (shots) await page.screenshot({ path: shotPath(`accueil-${theme}-bas.png`, shots) });
    expect(await auditUi(page, { scope: ".mobile-dashboard" })).toEqual([]);
    // Quotas as the last section, no banner: what the founder sees.
    const bare = await homeBottom(page, true);
    expect(bare.last, "Quotas IA above the field and the bar").toBeLessThanOrEqual(bare.top);
    if (shots) await page.screenshot({ path: shotPath(`accueil-${theme}-bas-quotas.png`, shots) });
  });
}

for (const theme of ["noyau", "light"]) {
  test(`iPhone 390 home ${theme}: cards, input above the keyboard, chips, Annuler`, async ({ page }) => {
    await open(page, theme);
    const shot = (name) => shots && page.screenshot({ path: shotPath(`accueil-${theme}-${name}.png`, shots) });

    // 1) A single card level: the active agents list has no background or border.
    const list = await page.locator(".mobile-dashboard .ny-home-agents").evaluate((el) => { const s = getComputedStyle(el); return { bg: s.backgroundColor, border: s.borderTopWidth }; });
    expect(list.bg).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
    expect(list.border).toBe("0px");
    await shot("1-accueil");
    expect(await auditUi(page, { scope: ".mobile-dashboard" })).toEqual([]);

    // 2) Input: field stuck above the keyboard, page visible behind a scrim, Annuler and chips touchable.
    await openKeyboard(page);
    const composer = page.locator(".ny-home-composer");
    const box = await composer.boundingBox();
    const visibleBottom = 844 - KEYBOARD;
    expect(box.y + box.height, "field above the keyboard").toBeLessThanOrEqual(visibleBottom);
    expect(visibleBottom - (box.y + box.height), "field stuck to the keyboard").toBeLessThanOrEqual(12);
    expect(box.y, "whole field in the visible area").toBeGreaterThanOrEqual(0);
    await expect(page.locator(".ny-home-hello h1"), "the page stays displayed").toBeVisible();
    await expect(composer.locator("textarea")).toHaveAttribute("placeholder", "");
    await shot("2-saisie");
    const cancel = composer.getByRole("button", { name: "Annuler" });
    const chip = composer.locator(".ny-home-chip").first();
    for (const target of [cancel, chip, composer.locator(".ny-home-plus"), composer.locator("textarea")]) expect(await reachable(target)).toBe(true);
    expect(await auditUi(page, { scope: ".ny-home-composer" })).toEqual([]);

    // Moteur chip: the sheet opens and closes; back to the field.
    await chip.tap();
    const sheet = page.locator(".ny-sheet").filter({ hasText: /Moteur/ });
    await expect(sheet).toBeVisible();
    await closeKeyboard(page);
    await shot("3-moteur");
    await sheet.locator(".ny-sheet-row").first().tap();
    await expect(sheet).toHaveCount(0);

    // Projet chip, if the demo has one.
    await openKeyboard(page);
    const project = composer.locator(".ny-home-chip").nth(1);
    if (await project.count()) {
      expect(await reachable(project)).toBe(true);
      await project.tap();
      const projects = page.locator(".ny-sheet").filter({ hasText: /Projet/ });
      await expect(projects).toBeVisible();
      await projects.locator(".ny-sheet-row").first().tap();
      await expect(projects).toHaveCount(0);
    }

    // Annuler: field collapsed, draft cleared, tab bar back.
    await openKeyboard(page);
    await composer.locator("textarea").fill("Brouillon");
    await cancel.tap();
    await closeKeyboard(page);
    await expect(page.locator(".ny-home-composer.open")).toHaveCount(0);
    await expect(composer.locator("textarea")).toHaveValue("");
    await expect(page.getByRole("navigation", { name: "Navigation principale" })).toBeVisible();

    // Tap outside: collapses the field and keeps the draft.
    await openKeyboard(page);
    await composer.locator("textarea").fill("À garder");
    await page.touchscreen.tap(195, 120);
    await closeKeyboard(page);
    await expect(page.locator(".ny-home-composer.open")).toHaveCount(0);
    await expect(composer.locator("textarea")).toHaveValue("À garder");
    await expect(page.locator(".ny-home-scrim")).toHaveCount(0);
  });

  test(`accueil iPhone 390 ${theme} : feuille Nouveau`, async ({ page }) => {
    await open(page, theme);
    for (const opener of [page.locator(".ny-home-top .ny-home-new"), page.locator(".ny-home-composer .ny-home-plus")]) {
      await opener.tap();
      const sheet = page.locator(".ny-new-sheet");
      await expect(sheet).toBeVisible();
      await expect(page.locator(".ny-newmenu-pop")).toHaveCount(0);
      await expect(sheet.locator(".ny-new-tile")).toHaveCount(2);
      await expect(sheet.locator('.ny-new-tile[data-new="agent"]')).toBeVisible();
      await expect(sheet.locator('.ny-new-tile[data-new="team"]')).toBeVisible();
      await expect(sheet.locator(".ny-modal-handle")).toBeVisible();
      await page.waitForTimeout(SHEET_SETTLE_MS);
      // Nothing touchable behind: the field and the bottom bar are under the sheet's scrim.
      for (const behind of [page.locator(".ny-home-composer textarea"), page.locator(".ny-pill-bar")]) expect(await reachable(behind)).toBe(false);
      // One line per item, fully inside the sheet, which scrolls if needed.
      const rows = await sheet.locator(".ny-new-list .ny-sheet-row").evaluateAll((items) => items.map((el) => el.getBoundingClientRect().height));
      expect(rows.length).toBeGreaterThan(3);
      for (const height of rows) expect(height).toBeLessThanOrEqual(56);
      const panel = await sheet.evaluate((el) => { const r = el.getBoundingClientRect(); return { bottom: r.bottom, top: r.top }; });
      expect(panel.bottom).toBeLessThanOrEqual(844 + 1);
      expect(panel.top).toBeGreaterThanOrEqual(0);
      if (shots) await page.screenshot({ path: shotPath(`nouveau-${theme}.png`, shots) });
      expect(await auditUi(page, { scope: ".ny-new-sheet" })).toEqual([]);
      // Toucher en dehors referme.
      await page.touchscreen.tap(195, 60);
      await expect(sheet).toHaveCount(0);
    }
  });

  test(`iPhone 390 Agents view ${theme}: no home field, last row touchable`, async ({ page }) => {
    await open(page, theme);
    await page.getByRole("navigation", { name: "Navigation principale" }).getByRole("button", { name: /^Agents/ }).tap();
    const screen = page.locator(".ny-m-screen");
    await expect(screen).toBeVisible();
    await expect(page.locator(".ny-home-composer")).toBeHidden();
    await screen.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(SCROLL_SETTLE_MS);
    const last = page.locator(".ny-m-screen .ny-m-thread").last();
    await expect(last).toBeVisible();
    const box = await last.boundingBox();
    const bar = await page.locator(".ny-pill-bar").boundingBox();
    expect(box.y + box.height, "last row above the tab bar").toBeLessThanOrEqual(bar.y + 1);
    expect(await reachable(last)).toBe(true);
    if (shots) await page.screenshot({ path: shotPath(`agents-bas-${theme}.png`, shots) });
  });
}

// Windows on phone, keyboard open: opaque background down to the bottom (under the translucent iOS keyboard), primary button
// right above the keys, active field visible, a single footer.
async function checkWindow(page, field, shotName) {
  await field.focus();
  await page.evaluate((px) => window.__keyboard(px), KEYBOARD);
  await expect(page.locator(".ny-modal-layer[data-kb]")).toHaveCount(1);
  await page.waitForTimeout(WINDOW_KEYBOARD_SETTLE_MS);
  // On a busy machine the window still moves after that pause.
  await waitForAnimations(page.locator(".ny-modal-layer[data-kb]"));
  await waitForStableBox(page.locator(".ny-modal-layer[data-kb] .ny-modal"));
  const visible = 844 - KEYBOARD;
  const report = await page.evaluate((visible) => {
    const modal = document.querySelector(".ny-modal-layer[data-kb] .ny-modal");
    const r = modal.getBoundingClientRect();
    const leaks = [];
    for (let y = visible - 40; y < 844; y += 12) for (const x of [8, 195, 382]) { const hit = document.elementFromPoint(x, y); if (!hit || !modal.contains(hit)) leaks.push([x, y, hit?.className || null]); }
    const bg = getComputedStyle(modal).backgroundColor;
    const primary = modal.querySelector(".ny-modal-actions .ny-btn--primary");
    const p = primary.getBoundingClientRect();
    const foot = modal.querySelector(".ny-modal-foot").getBoundingClientRect();
    const field = document.activeElement.getBoundingClientRect();
    const hit = document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2);
    return { top: r.top, bottom: r.bottom, leaks, bg, primary: { top: p.top, bottom: p.bottom }, primaryHit: Boolean(hit && primary.contains(hit)), foot: foot.height, field: { top: field.top, bottom: field.bottom } };
  }, visible);
  if (shots) await page.screenshot({ path: shotPath(`${shotName}.png`, shots) });
  expect(report.leaks, "no page pixel between the window and the keyboard").toEqual([]);
  expect(report.bottom).toBeGreaterThanOrEqual(843);
  expect(report.bg, "fond opaque").not.toMatch(/rgba\(.*, 0(\.\d+)?\)$/);
  expect(report.primary.bottom, "primary button above the keyboard").toBeLessThanOrEqual(visible);
  expect(visible - report.primary.bottom, "stuck to the keyboard").toBeLessThanOrEqual(24);
  expect(report.primaryHit, "bouton principal touchable").toBe(true);
  expect(report.foot, "a single footer").toBeLessThanOrEqual(72);
  expect(report.field.top, "champ actif visible").toBeGreaterThanOrEqual(0);
  expect(report.field.bottom).toBeLessThanOrEqual(visible - report.foot + 1);
  expect(await auditUi(page, { scope: ".ny-modal-layer[data-kb] .ny-modal" })).toEqual([]);
  await page.evaluate(() => window.__keyboard(0));
}

for (const theme of ["noyau", "light"]) {
  test(`iPhone 390 windows ${theme}: keyboard open, opaque background, primary button above`, async ({ page }) => {
    await open(page, theme);
    // New team (founder's case): help under the field, not in the footer.
    await page.locator(".mobile-home-team").tap();
    const team = page.locator(".team-launch");
    await expect(team).toBeVisible();
    await expect(team.locator(".team-field-hint")).toBeVisible();
    await checkWindow(page, team.locator("#team-topic"), `fenetre-equipe-${theme}`);
    await team.getByRole("button", { name: "Fermer" }).tap();
    await expect(team).toHaveCount(0);
    // Nouvel agent, opened from the « Nouveau » sheet.
    await page.locator(".ny-home-top .ny-home-new").tap();
    await page.locator('.ny-new-sheet [data-new="agent"]').tap();
    const agent = page.locator(".new-agent-modal");
    await expect(agent).toBeVisible();
    await page.waitForTimeout(SHEET_SETTLE_MS);
    await checkWindow(page, agent.locator("textarea, input:not([type=checkbox]):not([type=radio]):not([type=hidden])").first(), `fenetre-agent-${theme}`);
  });
}
