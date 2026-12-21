// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Let the actions sheet finish opening before the capture.
const SHEET_SETTLE_MS = 400;

// Holding the key exercises repeated key events.
const KEY_REPEAT_HOLD_MS = 800;
const captures = ".data/e2e-results";
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function openTerminal(page, theme, ready = ".ny-pk") {
  const profile = { id: "owner", name: "Test", theme, primary: true, hasPassword: true };
  const shell = { id: "noyau-shell", name: "Shell", assistant: "shell", managed: true, canEdit: true, profileId: "owner", cwd: "/atlas", projectId: "atlas", agentStatus: { state: "available", label: "Disponible" } };
  const sent = [];
  await seedStorage(page, { theme });
  await page.routeWebSocket(/\/ws\/terminal\//, (ws) => {
    ws.onMessage((raw) => { try { sent.push(JSON.parse(String(raw))); } catch { /* binary frames are not ours */ } });
    ws.send(JSON.stringify({ type: "output", data: "atlas $ " }));
  });
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [shell], quotas: {}, assistants: {} };
    else if (path === "/api/projects") body = { projects: [{ id: "atlas", name: "Atlas", canEdit: true }] };
    else if (path === "/api/todos") body = { todos: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?session=noyau-shell");
  await page.locator(ready).waitFor({ state: "attached" });
  return sent;
}

const keys = (sent) => sent.filter((m) => m.type === "key").map((m) => m.key);
const inputs = (sent) => sent.filter((m) => m.type === "input").map((m) => m.data);

for (const theme of ["noyau", "light"]) {
  test(`phone terminal key row: keys, modifiers, repeat and actions sheet (${theme})`, async ({ page }) => {
    const sent = await openTerminal(page, theme);
    const bar = page.getByRole("toolbar", { name: "Touches du terminal" });
    // One thin row, Noyau's actions behind a single "+": no wall of square buttons.
    const box = await bar.boundingBox();
    expect(box.height).toBeLessThanOrEqual(40);
    await expect(bar.locator(".key-row")).toHaveCount(0);
    await expect(bar.getByRole("button", { name: "Actions du terminal" })).toBeVisible();
    // The four arrows sit side by side without scrolling, clear of the right-edge fade.
    await expect(bar.getByRole("button", { name: /^(Afficher|Masquer) le clavier$/ })).toBeVisible();
    const scroll = await bar.locator(".ny-pk-scroll").boundingBox();
    for (const name of ["Flèche gauche", "Flèche haut", "Flèche bas", "Flèche droite"]) {
      const arrow = await bar.getByRole("button", { name }).boundingBox();
      expect(arrow.x).toBeGreaterThanOrEqual(scroll.x);
      expect(arrow.x + arrow.width).toBeLessThanOrEqual(scroll.x + scroll.width - 16);
    }

    await bar.getByRole("button", { name: "Échap" }).tap();
    await bar.getByRole("button", { name: "Flèche gauche" }).tap();
    await expect.poll(() => keys(sent)).toEqual(["Escape", "ArrowLeft"]);

    // Ctrl once: armed for the next letter, then released.
    const ctrl = bar.getByRole("button", { name: "Ctrl", exact: true });
    await ctrl.tap();
    await expect(ctrl).toHaveAttribute("aria-pressed", "true");
    await page.locator(".terminal-keyboard-capture").focus();
    await page.keyboard.type("c");
    await expect.poll(() => inputs(sent)).toContain("\x03");
    await expect(ctrl).toHaveAttribute("aria-pressed", "false");

    // Two taps lock it until the third.
    await ctrl.tap(); await ctrl.tap();
    const locked = bar.getByRole("button", { name: "Ctrl verrouillé" });
    await expect(locked).toHaveAttribute("aria-pressed", "true");
    await page.locator(".terminal-keyboard-capture").focus();
    await page.keyboard.type("d");
    await page.keyboard.type("l");
    await expect.poll(() => inputs(sent).filter((d) => d === "\x04" || d === "\x0c")).toEqual(["\x04", "\x0c"]);
    await expect(locked).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: `${captures}/terminal-keys-${theme}.png` });
    await bar.locator(".ny-pk-scroll").evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await expect(bar.getByRole("button", { name: "Entrée" })).toBeInViewport();
    await page.screenshot({ path: `${captures}/terminal-keys-end-${theme}.png` });
    await locked.tap();
    await expect(ctrl).toHaveAttribute("aria-pressed", "false");

    // Holding an arrow repeats it.
    const up = await bar.getByRole("button", { name: "Flèche haut" }).boundingBox();
    await page.mouse.move(up.x + up.width / 2, up.y + up.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(KEY_REPEAT_HOLD_MS);
    await page.mouse.up();
    expect(keys(sent).filter((k) => k === "ArrowUp").length).toBeGreaterThanOrEqual(3);

    expect(await auditUi(page, { scope: ".ny-pk", touchMin: 36 })).toEqual([]);

    await bar.getByRole("button", { name: "Actions du terminal" }).tap();
    const sheet = page.getByRole("dialog", { name: "Actions du terminal" });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator(".ny-pk-top > *")).toHaveCount(3);
    for (const label of ["Joindre", "Coller", "Dicter"]) await expect(sheet.locator(".ny-pk-top")).toContainText(label);
    const groups = { "Écran": ["Copier l'écran", "Texte de l'écran", "Coller image du presse-papiers"], Agent: ["Taguer une tâche", "Redémarrer l'agent", "Travailler dessus"], "Créer": ["Créer fichier texte direct"] };
    for (const [group, labels] of Object.entries(groups)) {
      const region = sheet.getByRole("region", { name: group });
      for (const label of labels) {
        const row = region.getByRole("button", { name: new RegExp(`^${label}`) });
        await expect(row).toBeVisible();
        const box = await row.boundingBox();
        expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeLessThanOrEqual(60);
      }
    }
    const panel = page.locator(".ny-modal.ny-pk-sheet");
    expect((await panel.boundingBox()).height).toBeLessThanOrEqual(844 * 0.7 + 1);
    expect(await panel.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toMatch(/rgba\(.*, 0(\.\d+)?\)|transparent/);
    await page.waitForTimeout(SHEET_SETTLE_MS);
    await page.screenshot({ path: `${captures}/terminal-actions-${theme}.png` });
    expect(await auditUi(page, { scope: ".ny-pk-sheet", touchMin: 40 })).toEqual([]);
  });
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });
  test("keeps the full key row", async ({ page }) => {
    await openTerminal(page, "noyau", ".terminal-controls .key-row");
    await expect(page.locator(".ny-pk")).toHaveCount(0);
  });
});

test("a narrow window without the sidebar keeps the phone header and its back button", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 844 });
  await openTerminal(page, "noyau");
  const back = page.locator(".terminal-back");
  await expect(back).toBeVisible();
  expect(await auditUi(page, { scope: ".terminal-toolbar" })).toEqual([]);
  await back.click();
  await expect(page.locator(".terminal-page")).toHaveCount(0);
});
