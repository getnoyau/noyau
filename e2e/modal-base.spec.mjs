// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { CASES } from "./overlay-cases.mjs";

// The shared window (apps/web/src/ui/modal.jsx): structure, aria, focus, Escape, stacking, scroll lock, phone sheet,
// iOS keyboard and reduced motion. Each window family is covered by ergo-dialogues.spec.mjs; this checks the base once.
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "parallel", timeout: 90_000 });

// Allow the mounted demo to finish its initial setup before opening controls.
const DEMO_BOOT_WAIT_MS = 800;

const prepare = (page, { theme = "noyau", lang = "fr", keyboard = false } = {}) => page.addInitScript(({ theme, lang, keyboard }) => {
  localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
  localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
  if (keyboard) {
    // iOS shrinks the visual viewport, not the layout one, when the keyboard opens: a controllable stand-in.
    const vv = new EventTarget(); vv.height = innerHeight; vv.width = innerWidth; vv.offsetTop = 0; vv.offsetLeft = 0; vv.scale = 1;
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => vv });
    window.__keyboard = (height) => { vv.height = innerHeight - height; vv.dispatchEvent(new Event("resize")); };
  }
}, { theme, lang, keyboard });

async function boot(page, query = "") {
  await page.goto(`/?demo=1${query}`);
  await page.waitForFunction(() => window.__noyauMounted, null, { timeout: 30_000 });
  await page.waitForTimeout(DEMO_BOOT_WAIT_MS);
}

// Opens « Nouvel agent » from the visible + button.
async function openNewAgent(page) {
  const trigger = page.locator('[data-tour="new-agent"]:visible, .ny-m-new:visible').first();
  await trigger.click();
  // Desktop: a menu item; phone: the « Agent » tile of the New sheet, once it has slid in.
  const item = page.locator('[role="menuitem"][data-new="agent"]:visible, .ny-new-sheet [data-new="agent"]:visible').first();
  if (await item.waitFor({ timeout: 3000 }).then(() => true, () => false)) await item.click();
  const dialog = page.locator(".ny-modal.new-agent-modal");
  await expect(dialog).toBeVisible();
  return dialog;
}

const drawerCase = CASES.find((item) => item.name === "git");
async function openDrawer(page) {
  await page.goto(`/?demo=1${drawerCase.url}`);
  await page.waitForFunction(() => window.__noyauMounted, null, { timeout: 30_000 });
  await page.waitForTimeout(DEMO_BOOT_WAIT_MS);
  await drawerCase.open(page);
  await drawerCase.then(page);
  return page.locator(".ny-modal.git-panel");
}

// Typing makes the window dirty: every way out asks first, Continuer keeps the text, Abandonner closes.
async function checkDiscard(page) {
  const dialog = await openNewAgent(page);
  const discard = dialog.locator(".ny-discard-card");
  // Untouched: closes at once.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const again = await openNewAgent(page);
  await again.locator("#first-prompt").fill("Refaire la page d'accueil");
  await page.keyboard.press("Escape");
  await expect(discard).toBeVisible();
  await expect(discard).toHaveAttribute("role", "alertdialog");
  await expect(discard.locator(".ny-discard-keep")).toBeFocused();
  // Escape on the confirmation means « Continuer ».
  await page.keyboard.press("Escape");
  await expect(discard).toBeHidden();
  await expect(again.locator("#first-prompt")).toHaveValue("Refaire la page d'accueil");
  await again.locator(".ny-modal-close").click();
  await expect(discard).toBeVisible();
  await discard.locator(".ny-discard-keep").click();
  await expect(discard).toBeHidden();
  await again.locator(".ny-modal-actions button").filter({ hasText: "Annuler" }).click();
  await expect(discard).toBeVisible();
  expect(await auditUi(page, { scope: ".ny-discard-card", touchMin: 40 })).toEqual([]);
  await discard.locator(".ny-discard-drop").click();
  await expect(again).toBeHidden();
  return discard;
}

const confirm = (page, message, options = {}) => page.evaluate(([message, options]) => import("/src/dialog-host.jsx").then((m) => { window.__answer = m.noyauConfirm(message, options); }), [message, options]);

// A label cuts its overflow for the ellipsis: its line must still be tall enough for g, p and y.
async function checkDescenders(page) {
  await confirm(page, "Archiver cet agent ?", { title: "Archiver", confirmLabel: "Copy typography", cancelLabel: "Keep typing" });
  const labels = page.locator(".ny-modal.ny-dialog .ny-btn-label");
  await expect(labels).toHaveCount(2);
  expect(await labels.evaluateAll((list) => list.filter((el) => el.scrollHeight > el.clientHeight).map((el) => `${el.textContent} ${el.scrollHeight}>${el.clientHeight}`))).toEqual([]);
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 860 } });

  test("structure, aria and keyboard", async ({ page }) => {
    await prepare(page);
    await boot(page);
    const dialog = await openNewAgent(page);
    await expect(dialog).toHaveAttribute("role", "dialog");
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    const title = dialog.locator(".ny-modal-title");
    await expect(title).toHaveText("Nouvel agent");
    expect(await dialog.getAttribute("aria-labelledby")).toBe(await title.getAttribute("id"));
    await expect(page.getByRole("dialog", { name: "Nouvel agent" })).toBeVisible();
    // Header, scrolling body, footer with the primary action last.
    await expect(dialog.locator(":scope > .ny-modal-head")).toHaveCount(1);
    await expect(dialog.locator(":scope > .ny-modal-body")).toHaveCount(1);
    expect(await dialog.locator(".ny-modal-body").evaluate((el) => getComputedStyle(el).overflowY)).toBe("auto");
    const buttons = dialog.locator(".ny-modal-actions > button");
    await expect(buttons.last()).toHaveClass(/ny-btn--primary/);
    // Background scroll is locked while open.
    await expect(page.locator("html")).toHaveClass(/ny-modal-open/);
    // Focus lands on the first field and Tab cycles inside.
    await expect(dialog.locator(":focus")).toHaveCount(1);
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await dialog.locator(".ny-modal-close").focus();
    await page.keyboard.press("Shift+Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator("html")).not.toHaveClass(/ny-modal-open/);
    // Focus is handed back to the opener.
    // The opener was a menu item, now gone: focus falls back to the control that opened the menu.
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest?.('[data-tour="new-agent"]')))).toBe(true);
  });

  test("a drag that ends on the backdrop does not close; a click on it does", async ({ page }) => {
    await prepare(page);
    await boot(page);
    const dialog = await openNewAgent(page);
    const box = await dialog.boundingBox();
    await page.mouse.move(box.x + 40, box.y + 120);
    await page.mouse.down();
    await page.mouse.move(8, 400, { steps: 4 });
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    await page.mouse.click(8, 400);
    await expect(dialog).toBeHidden();
  });

  test("a confirmation stacks above a window; Escape closes only the top one", async ({ page }) => {
    await prepare(page);
    await boot(page);
    const dialog = await openNewAgent(page);
    await confirm(page, "Supprimer définitivement cet élément ?", { tone: "danger", title: "Supprimer", confirmLabel: "Supprimer" });
    const alert = page.locator(".ny-modal.ny-dialog");
    await expect(alert).toBeVisible();
    await expect(alert).toHaveAttribute("role", "alertdialog");
    // Destructive: focus starts on Cancel, never on the red button.
    await expect(alert.locator(".ny-dialog-cancel")).toBeFocused();
    const z = await page.evaluate(() => [...document.querySelectorAll(".ny-modal-layer")].map((el) => Number(getComputedStyle(el).zIndex)));
    expect(z[z.length - 1]).toBeGreaterThan(z[0]);
    expect(await auditUi(page, { scope: ".ny-dialog" })).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(alert).toBeHidden();
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => window.__answer)).toBe(false);
    await expect(page.locator("html")).toHaveClass(/ny-modal-open/);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("button labels keep their descenders", async ({ page }) => {
    await prepare(page);
    await boot(page);
    await checkDescenders(page);
  });

  test("long English text wraps inside a confirmation", async ({ page }) => {
    await prepare(page, { lang: "en", theme: "light" });
    await boot(page);
    await confirm(page, "This will permanently remove the shared workspace “Quarterly infrastructure migration and observability overhaul” together with every task, note and file attached to it.\n\nPeople it was shared with lose access immediately.", { title: "Delete the shared workspace “Quarterly infrastructure migration and observability overhaul”?", tone: "danger", confirmLabel: "Delete workspace" });
    const alert = page.locator(".ny-modal.ny-dialog");
    await expect(alert).toBeVisible();
    expect(await auditUi(page, { scope: ".ny-dialog" })).toEqual([]);
    const box = await alert.boundingBox();
    expect(box.width).toBeLessThanOrEqual(422);
  });

  test("reduced motion: no animation", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await prepare(page);
    await boot(page);
    const dialog = await openNewAgent(page);
    expect(await dialog.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    expect(await page.locator(".ny-modal-layer").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  });
});

test.describe("desktop · dirty and drawer", () => {
  test.use({ viewport: { width: 1280, height: 860 } });

  test("dirty window: Escape, ×, Annuler and the backdrop ask before discarding", async ({ page }) => {
    await prepare(page);
    await boot(page);
    await checkDiscard(page);
    const dialog = await openNewAgent(page);
    await dialog.locator("#first-prompt").fill("x");
    await page.mouse.click(8, 400);
    await expect(dialog.locator(".ny-discard-card")).toBeVisible();
    await expect(dialog).toBeVisible();
  });

  test("drawer: right edge, full height, focus kept inside, Escape closes", async ({ page }) => {
    await prepare(page, { theme: "light" });
    const drawer = await openDrawer(page);
    await expect(drawer).toHaveClass(/ny-modal--drawer/);
    await expect(drawer).toHaveAttribute("aria-modal", "true");
    await expect.poll(async () => { const b = await drawer.boundingBox(); return [Math.round(b.x + b.width), Math.round(b.y), Math.round(b.height)]; }).toEqual([1280, 0, 860]);
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press("Tab");
      expect(await drawer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("bottom sheet: handle, anchored to the bottom, full-width primary", async ({ page }) => {
    await prepare(page, { theme: "light" });
    await boot(page);
    await confirm(page, "Archiver cet agent ?", { title: "Archiver", confirmLabel: "Archiver" });
    const sheet = page.locator(".ny-modal.ny-dialog");
    await expect(sheet).toBeVisible();
    await expect(sheet.locator(".ny-modal-handle")).toBeVisible();
    // Measured once the entry slide is over.
    await expect.poll(async () => { const b = await sheet.boundingBox(); return Math.round(b.y + b.height); }).toBe(844);
    const box = await sheet.boundingBox();
    expect(Math.round(box.x)).toBe(0);
    expect(Math.round(box.width)).toBe(390);
    const primary = await sheet.locator(".ny-dialog-confirm").boundingBox();
    const cancel = await sheet.locator(".ny-dialog-cancel").boundingBox();
    expect(primary.y).toBeGreaterThan(cancel.y);
    expect(primary.height).toBeGreaterThanOrEqual(44);
    expect(await auditUi(page, { scope: ".ny-dialog", touchMin: 40 })).toEqual([]);
  });

  test("button labels keep their descenders", async ({ page }) => {
    await prepare(page);
    await boot(page);
    await checkDescenders(page);
  });

  test("swipe down on the handle closes the sheet", async ({ page }) => {
    await prepare(page);
    await boot(page);
    await confirm(page, "Archiver cet agent ?", { title: "Archiver" });
    const sheet = page.locator(".ny-modal.ny-dialog");
    await expect(sheet).toBeVisible();
    // Grab the handle where it rests, once the entry slide is over.
    await expect.poll(async () => { const b = await sheet.boundingBox(); return Math.round(b.y + b.height); }).toBe(844);
    const handle = await sheet.locator(".ny-modal-handle").boundingBox();
    const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x, y + 200, { steps: 6 }); await page.mouse.up();
    await expect(sheet).toBeHidden();
  });

  test("a tap on the header close button closes the sheet (the drag zone does not swallow it)", async ({ page }) => {
    await prepare(page);
    await boot(page);
    await confirm(page, "Archiver cet agent ?", { title: "Archiver" });
    const sheet = page.locator(".ny-modal.ny-dialog");
    await expect(sheet).toBeVisible();
    await sheet.locator(".ny-modal-close").tap();
    await expect(sheet).toBeHidden();
    expect(await page.evaluate(() => window.__answer)).toBe(false);
  });

  test("full screen window covers the screen with its close button reachable", async ({ page }) => {
    await prepare(page);
    await boot(page);
    const dialog = await openNewAgent(page);
    const box = await dialog.boundingBox();
    expect(Math.round(box.width)).toBe(390);
    expect(Math.round(box.height)).toBe(844);
    await expect(dialog.locator(".ny-modal-close")).toBeInViewport();
    await expect(dialog.locator(".ny-modal-actions .ny-btn--primary")).toBeInViewport();
  });

  test("iOS keyboard: the sheet rises above it and the field stays visible", async ({ page }) => {
    await prepare(page, { keyboard: true });
    await boot(page);
    await page.evaluate(() => import("/src/dialog-host.jsx").then((m) => { window.__answer = m.noyauPrompt("Nom du dossier", { title: "Nouveau dossier" }); }));
    const sheet = page.locator(".ny-modal.ny-dialog");
    await expect(sheet).toBeVisible();
    const input = sheet.locator(".ny-dialog-input");
    await input.focus();
    await page.evaluate(() => window.__keyboard(320));
    await expect(page.locator(".ny-modal-layer")).toHaveAttribute("data-kb", "");
    // The sheet still ends at the screen bottom, its opaque background under the keys; its footer sits above them.
    await expect.poll(async () => { const foot = await sheet.locator(".ny-modal-foot").boundingBox(); return Math.round(foot.y + foot.height); }).toBeLessThanOrEqual(844 - 320 + 1);
    const field = await input.boundingBox();
    expect(field.y + field.height).toBeLessThanOrEqual(844 - 320);
    expect(field.y).toBeGreaterThanOrEqual(0);
    await page.evaluate(() => window.__keyboard(0));
    await expect(page.locator(".ny-modal-layer")).not.toHaveAttribute("data-kb", "");
  });

  test("dirty window on the phone: the confirmation is a bottom card inside the sheet", async ({ page }) => {
    await prepare(page, { theme: "light" });
    await boot(page);
    const dialog = await openNewAgent(page);
    await dialog.locator("#first-prompt").fill("Refaire la page d'accueil");
    await dialog.locator(".ny-modal-close").tap();
    const card = dialog.locator(".ny-discard-card");
    await expect(card).toBeVisible();
    await expect.poll(async () => { const b = await card.boundingBox(); return Math.round(b.y + b.height); }).toBeGreaterThan(700);
    expect(await auditUi(page, { scope: ".ny-discard-card", touchMin: 40 })).toEqual([]);
    await card.locator(".ny-discard-drop").tap();
    await expect(dialog).toBeHidden();
  });

  test("drawer on the phone is full screen with its close button reachable", async ({ page }) => {
    await prepare(page);
    const drawer = await openDrawer(page);
    await expect.poll(async () => { const b = await drawer.boundingBox(); return [Math.round(b.x), Math.round(b.width), Math.round(b.height)]; }).toEqual([0, 390, 844]);
    const close = drawer.getByRole("button", { name: "Fermer", exact: true });
    await expect(close).toBeInViewport();
    await close.tap();
    await expect(drawer).toBeHidden();
  });
});
