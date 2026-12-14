// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";
import { routeSidebarFixture, sidebarFixture } from "./helpers/sidebar-fixture.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

// Desktop navigation: resizable from its edge, dockable on either side, both kept per device.
// SIDEBAR_CAPTURE=<dir> saves the screenshots there.
const dir = process.env.SIDEBAR_CAPTURE || "";
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function open(page, { theme = "noyau", width = 1280, height = 860, init = {}, phone = false } = {}) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(({ theme, init }) => {
    if (sessionStorage.getItem("e2e-init")) return;
    sessionStorage.setItem("e2e-init", "1");
    localStorage.setItem("noyau:theme", theme);
    for (const [key, value] of Object.entries(init)) localStorage.setItem(key, value);
  }, { theme, init });
  await routeSidebarFixture(page, sidebarFixture(Date.now(), { theme }));
  await page.goto("/");
  // On a phone the navigation is the bottom dock, the sidebar stays off screen.
  await expect(page.locator(phone ? ".app-shell" : ".ny-sidebar")).toBeVisible();
  if (!phone) await expect(page.locator(".ny-nav-skeleton")).toHaveCount(0);
  await waitForAnimations(page);
}

const sidebar = (page) => page.locator(".ny-sidebar");
const handle = (page) => sidebar(page).getByRole("separator", { name: "Redimensionner la barre latérale" });
const box = async (locator) => locator.boundingBox();
const stored = (page) => page.evaluate(() => ({ width: localStorage.getItem("noyau:sidebar-width"), side: localStorage.getItem("noyau:sidebar-side") }));

async function dragBy(page, dx) {
  const area = await box(handle(page));
  const x = area.x + area.width / 2;
  const y = area.y + area.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y, { steps: 4 });
  await page.mouse.up();
}

test("resizes from its edge and the keyboard, kept after a reload, double-click resets", async ({ page }) => {
  await open(page);
  expect(Math.round((await box(sidebar(page))).width)).toBe(272);
  await expect(handle(page)).toHaveCSS("cursor", "col-resize");

  await dragBy(page, 80);
  expect(Math.round((await box(sidebar(page))).width)).toBe(352);
  expect(Math.round((await box(page.locator(".content"))).x)).toBe(352);
  expect((await stored(page)).width).toBe("352");

  await page.reload();
  await expect(sidebar(page)).toBeVisible();
  expect(Math.round((await box(sidebar(page))).width)).toBe(352);

  await handle(page).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "336");
  await page.keyboard.press("End");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "440");
  await page.keyboard.press("Home");
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "208");

  await handle(page).dblclick();
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "272");
  expect((await stored(page)).width).toBeNull();
});

test("dragged well below its minimum, it folds away", async ({ page }) => {
  await open(page);
  await dragBy(page, -180);
  await expect(page.locator(".app-shell")).toHaveClass(/sidebar-folded/);
  await page.locator(".ny-sidebar-reopen").click();
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-folded/);
  // Reopened at the width it had before the drag.
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "272");
});

test("docks on the right, swaps sides with the conversation panel, kept after a reload", async ({ page }) => {
  await open(page, { width: 1440 });
  // Docking lives with the other layout choices, behind "Customize the menu".
  await sidebar(page).locator(".ny-nav-customize").click();
  await sidebar(page).getByRole("button", { name: "Placer la barre latérale à droite" }).click();
  await sidebar(page).locator(".ny-nav-done").click();
  await expect(page.locator(".app-shell")).toHaveClass(/sidebar-right/);
  let nav = await box(sidebar(page));
  expect(Math.round(nav.x + nav.width)).toBe(1440);
  expect(Math.round((await box(page.locator(".content"))).x)).toBe(0);
  expect((await stored(page)).side).toBe("right");

  // On the right the handle is on its left edge: dragging left widens it.
  await dragBy(page, -60);
  expect(Math.round((await box(sidebar(page))).width)).toBe(332);

  await page.reload();
  await expect(page.locator(".app-shell")).toHaveClass(/sidebar-right/);
  nav = await box(sidebar(page));
  expect(Math.round(nav.width)).toBe(332);
  expect(Math.round(nav.x + nav.width)).toBe(1440);

  // An open conversation puts its panel on the left, its handle on the panel's right edge.
  await sidebar(page).locator("button.ny-thread").first().click();
  const panel = page.locator("aside.agent-workbench");
  await expect(panel).toBeVisible();
  const column = await box(page.locator(".agent-chat-column"));
  const side = await box(panel);
  expect(side.x).toBeLessThan(column.x);
  expect(side.x + side.width).toBeLessThanOrEqual(column.x + 1);
  const workbenchHandle = panel.getByRole("separator");
  const before = Number(await workbenchHandle.getAttribute("aria-valuenow"));
  await workbenchHandle.focus();
  await page.keyboard.press("ArrowRight");
  await expect(workbenchHandle).toHaveAttribute("aria-valuenow", String(before + 16));
  await page.screenshot({ path: shotPath("sidebar-right-conversation-1440.png", dir) });

  await sidebar(page).locator(".ny-nav-customize").click();
  await sidebar(page).getByRole("button", { name: "Placer la barre latérale à gauche" }).click();
  await sidebar(page).locator(".ny-nav-done").click();
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-right/);
  expect(Math.round((await box(sidebar(page))).x)).toBe(0);
  expect((await stored(page)).side).toBeNull();
});

for (const theme of ["noyau", "light"]) {
  for (const viewport of [1280, 1440]) {
    const states = [
      { name: "min", init: { "noyau:sidebar-width": "208" } },
      { name: "default", init: {} },
      { name: "max", init: { "noyau:sidebar-width": "440" } },
      { name: "right", init: { "noyau:sidebar-side": "right" } },
    ];
    for (const state of states) {
      test(`ui audit ${state.name} ${viewport}px ${theme}`, async ({ page }) => {
        await open(page, { theme, width: viewport, init: state.init });
        expect(await auditUi(page, { scope: ".ny-sidebar" })).toEqual([]);
        // The Ctrl K hint stays readable down to the narrowest sidebar, inside its button.
        const kbd = sidebar(page).locator(".ny-search kbd");
        await expect(kbd).toBeVisible();
        expect((await box(kbd)).x + (await box(kbd)).width).toBeLessThanOrEqual((await box(sidebar(page).locator(".ny-search"))).x + (await box(sidebar(page).locator(".ny-search"))).width);
        await page.screenshot({ path: shotPath(`sidebar-${state.name}-${viewport}-${theme}.png`, dir) });
      });
    }
  }
  test(`phone layout unchanged (390px, ${theme})`, async ({ page }) => {
    await open(page, { theme, width: 390, height: 844, init: { "noyau:sidebar-width": "440", "noyau:sidebar-side": "right" }, phone: true });
    // The saved side and width only apply from 760 px: the phone layout ignores them.
    await expect(handle(page)).toBeHidden();
    await expect(sidebar(page).locator(".ny-sidebar-dock")).toBeHidden();
    const content = await box(page.locator(".content"));
    expect([Math.round(content.x), Math.round(content.width)]).toEqual([0, 390]);
    expect(await auditUi(page)).toEqual([]);
    await page.screenshot({ path: shotPath(`sidebar-phone-390-${theme}.png`, dir) });
  });
}
