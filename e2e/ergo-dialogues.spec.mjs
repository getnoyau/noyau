// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { CASES } from "./overlay-cases.mjs";
import { watchOverlays, findOverlay, overlayIssues, isOverlayOpen, clickOutside, auditOverlay } from "./overlay-probe.mjs";
import { onPageError } from "./helpers/page-errors.mjs";
import { waitForAnimations, waitForQuietPage, watchRequests } from "./helpers/settle.mjs";

// Longest wait for a page that never stops changing: the demo shell before the overlay observers are installed, then the
// overlay itself (some are positioned by script, not by CSS animations).
const APP_SETTLE_MS = 1200;
const OVERLAY_SETTLE_MS = 400;

// Every popup of the demo (dialogs, sheets, menus, popovers, palette): on screen, never under the bottom bar,
// scrolls inside, focus inside, primary action placed right, closes on Escape and on a click outside. Audit docs/audits/ergo-dialogues.md.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "parallel", timeout: 90_000 });

const RUNS = [
  { width: 1280, height: 860, tag: "desktop", theme: "noyau", lang: "fr" },
  { width: 1280, height: 860, tag: "desktop", theme: "light", lang: "fr" },
  { width: 390, height: 844, tag: "phone", theme: "noyau", lang: "fr" },
  { width: 390, height: 844, tag: "phone", theme: "light", lang: "fr" },
  { width: 1280, height: 860, tag: "desktop", theme: "noyau", lang: "en" },
  { width: 1280, height: 860, tag: "desktop", theme: "light", lang: "en" },
  { width: 390, height: 844, tag: "phone", theme: "noyau", lang: "en" },
  { width: 390, height: 844, tag: "phone", theme: "light", lang: "en" },
];

const focusInside = (page) => page.evaluate(() => { const el = document.querySelector("[data-probe=overlay]"); const a = document.activeElement; return Boolean(el && a && (el === a || el.contains(a))); });

// The help panel's screen-reader-only status text is clipped on purpose.
const IGNORE = [".ny-guide-sr"];

async function openCase(page, c, phone) {
  watchRequests(page);
  await page.goto(`/?demo=1${c.url}`);
  // Under a full parallel run the dev server can take more than 30 s to serve the whole module graph.
  await page.waitForFunction(() => window.__noyauMounted, null, { timeout: 60_000 });
  await waitForQuietPage(page, { maxMs: APP_SETTLE_MS });
  await watchOverlays(page);
  await c.open(page, phone);
  if (c.then) await c.then(page, phone);
  await waitForQuietPage(page, { maxMs: OVERLAY_SETTLE_MS });
  // A phone sheet can still be sliding in after that pause in WebKit: measure where it lands.
  await waitForAnimations(page);
  // A window loaded on demand can mount after that pause on a busy machine.
  let info = null;
  await expect.poll(async () => (info = await findOverlay(page, c.selector)), { message: `${c.name} opens` }).not.toBeNull();
  return info;
}

test("the popup is found even when the page behind it is still loading", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.addInitScript(() => { localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true })); });
  await page.goto("/?demo=1");
  await page.waitForFunction(() => window.__noyauMounted, null, { timeout: 60_000 });
  await expect(page.locator(".ny-new-button:visible")).toBeVisible();
  await watchOverlays(page);
  await page.locator(".ny-new-button:visible").click();
  await expect(page.locator(".sidebar-new-menu")).toBeVisible();
  await page.evaluate(() => document.querySelector(".ny-sidebar").append(Object.assign(document.createElement("p"), { textContent: "late" })));
  expect((await findOverlay(page))?.cls).toContain("sidebar-new-menu");
});

for (const run of RUNS) {
  const phone = run.width < 760;
  test.describe(`${run.tag} · ${run.theme} · ${run.lang}`, () => {
    test.use({ viewport: { width: run.width, height: run.height }, isMobile: phone, hasTouch: phone, locale: run.lang === "en" ? "en-US" : "fr-FR" });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(({ theme, lang }) => {
        localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
        localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
      }, run);
    });
    for (const c of CASES) {
      if (c.only && c.only !== run.tag) continue;
      test(`${c.name}`, async ({ page }) => {
        const errors = [];
        onPageError(page, (error) => errors.push(error.message));
        await openCase(page, c, phone);
        expect(await overlayIssues(page, { phone, menu: c.menu, keyboardOnly: c.keyboardOnly })).toEqual([]);
        expect(await auditOverlay(page, { phone, ignore: IGNORE })).toEqual([]);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${c.name}-${run.tag}-${run.theme}-${run.lang}.png` });
        // A window keeps the keyboard inside: Tab and Shift+Tab cycle through its controls only.
        if (!c.menu) for (const key of [...Array(12).fill("Tab"), "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
          await page.keyboard.press(key);
          expect(await focusInside(page), `${key} keeps focus inside`).toBe(true);
        }
        await page.keyboard.press("Escape");
        await expect.poll(() => isOverlayOpen(page), { message: "Escape closes" }).toBe(false);
        // Focus comes back to the page (the control that opened it), never lost on <body>.
        if (!c.menu && !phone && !c.noOpener) await expect.poll(() => page.evaluate(() => Boolean(document.activeElement && document.activeElement !== document.body)), { message: "focus returns" }).toBe(true);
        const again = await openCase(page, c, phone);
        // A full-screen phone sheet has no outside to click: Escape and its close button cover it.
        const fullScreen = again.rect.width >= again.vw - 2 && again.rect.height >= again.vh - 2;
        if (await clickOutside(page)) await expect.poll(() => isOverlayOpen(page), { message: "a click outside closes" }).toBe(false);
        else expect(fullScreen, "only a full-screen panel has no outside").toBe(true);
        expect(errors).toEqual([]);
      });
    }
  });
}
