// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Reorder the side menu: small button next to the search, order and hidden sections kept after reload.
test.use({ serviceWorkers: "block" });
const CASES = [
  { width: 1280, height: 900, theme: "noyau", lang: "fr" },
  { width: 1280, height: 900, theme: "light", lang: "en" },
  // Wide screens scale the interface (root-scale.js): dragging must still land where the pointer is.
  { width: 2560, height: 1440, theme: "noyau", lang: "en" },
  { width: 2560, height: 1440, theme: "light", lang: "fr" },
  { width: 3840, height: 2160, theme: "noyau", lang: "fr" },
  { width: 3840, height: 2160, theme: "light", lang: "en" },
];

for (const item of CASES) {
  test(`reorderable menu ${item.width}px ${item.theme} ${item.lang}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: item.width, height: item.height }, locale: item.lang === "en" ? "en-US" : "fr-FR", serviceWorkers: "block" });
    const page = await context.newPage();
    await page.addInitScript(({ theme, lang }) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:demo", "1");
      localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
      localStorage.removeItem("noyau:nav-layout");
    }, item);
    await page.goto("/?demo=1");
    const nav = page.locator(".ny-sidebar .main-nav");
    await nav.locator("button").first().waitFor();
    await page.waitForLoadState("networkidle");
    await waitForAnimations(page);
    const labels = () => nav.locator(":scope > button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
    const before = await labels();
    const actionsHeight = await page.locator(".ny-sidebar-actions").evaluate((el) => el.getBoundingClientRect().height);

    const toggle = page.locator(".ny-nav-customize");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    // The button fits in the existing row: no extra line.
    expect(await page.locator(".ny-sidebar-actions").evaluate((el) => el.getBoundingClientRect().height)).toBe(actionsHeight);
    const rows = page.locator(".ny-nav-edit li");
    await expect(rows).toHaveCount(before.length);
    // Each section keeps its icon visible (stroke-only icons have no fill).
    const strokes = await rows.evaluateAll((items) => items.map((li) => { const svg = li.querySelector(":scope > span svg"); const style = svg && getComputedStyle(svg.querySelector("path, rect, circle") || svg); return style ? style.stroke !== "none" || style.fill !== "none" : false; }));
    expect(strokes.every(Boolean)).toBe(true);
    expect(await auditUi(page, { scope: ".ny-sidebar .main-nav", touchMin: 24 })).toEqual([]);

    // Keyboard: the second section moves to the top.
    await rows.nth(1).locator(".ny-nav-grip").press("ArrowUp");
    // Mouse: the first (Accueil, now 2nd) drags all the way down.
    const grip = rows.nth(1).locator(".ny-nav-grip");
    const from = await grip.boundingBox();
    const to = await rows.last().boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    // Hide the new first section.
    await rows.first().locator(".ny-nav-eye").click();
    await expect(rows.first()).toHaveClass(/is-hidden/);
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    const expected = [...before.slice(2), before[0]];
    await expect.poll(labels).toEqual(expected);
    await page.reload();
    await nav.locator("button").first().waitFor();
    // "Partages" only appears once the demo profiles and shares have loaded (ead0416b).
    await expect.poll(labels).toEqual(expected);

    // Reset restores the original order.
    await toggle.click();
    await page.locator(".ny-nav-reset").click();
    await page.locator(".ny-nav-done").click();
    await expect.poll(labels).toEqual(before);
    await context.close();
  });
}

// A narrow sidebar with a customized menu shows all three footer buttons: they wrap, never widen the sidebar.
for (const theme of ["noyau", "light"]) {
  test(`edit footer fits a narrow sidebar ${theme}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "fr-FR", serviceWorkers: "block" });
    const page = await context.newPage();
    await page.addInitScript((value) => {
      localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1");
      localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
      localStorage.removeItem("noyau:nav-layout"); localStorage.setItem("noyau:sidebar-width", "224");
    }, theme);
    await page.goto("/?demo=1");
    await page.locator(".ny-nav-customize").click();
    await page.locator(".ny-nav-edit li .ny-nav-eye").last().click();
    await expect(page.locator(".ny-nav-reset")).toBeVisible();
    const fit = await page.evaluate(() => {
      const sidebar = document.querySelector(".ny-sidebar").getBoundingClientRect();
      return [...document.querySelectorAll(".ny-nav-edit-foot button")].every((button) => button.getBoundingClientRect().right <= sidebar.right);
    });
    expect(fit).toBe(true);
    expect(await auditUi(page, { scope: ".ny-sidebar .main-nav", touchMin: 24 })).toEqual([]);
    await context.close();
  });
}
