// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
import { mockApi } from "./helpers/shell-fixtures.mjs";

// Desktop navigation: sidebar, page header, useful Ctrl+K palette at rest, Settings in sections.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedStorage(page);
  await mockApi(page);
});

test("the sidebar leads to the views and marks the current page", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Vues" });
  await expect(nav.getByRole("button", { name: "Accueil" })).toHaveAttribute("aria-current", "page");
  for (const [label, title] of [["Projets", "Projets"], ["Tâches", "Tâches"], ["Accueil", "Accueil"]]) {
    await nav.getByRole("button", { name: label }).click();
    await expect(nav.getByRole("button", { name: label })).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".ny-page-head h1")).toHaveText(title);
  }
  await page.locator(".ny-foot-settings:not(.ny-foot-admin)").click();
  await expect(page.locator(".settings-page")).toBeVisible();
  await expect(page.locator(".ny-foot-settings:not(.ny-foot-admin)")).toHaveAttribute("aria-current", "page");
});

test("the Ctrl+K palette offers actions at rest and opens a view", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".content")).toBeVisible();
  const palette = page.getByRole("dialog", { name: "Palette de commandes" });
  // The shortcut subscribes after the first render: retry until it opens.
  await expect(async () => { await page.keyboard.press("Control+k"); await expect(palette).toBeVisible({ timeout: 500 }); }).toPass();
  await expect(palette.getByRole("heading", { name: "Aller à" })).toBeVisible();
  expect(await palette.getByRole("option").count()).toBeGreaterThan(3);
  await palette.getByRole("textbox", { name: "Rechercher" }).fill("Projets");
  await palette.getByRole("option", { name: /Projets/ }).first().click();
  await expect(palette).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Vues" }).getByRole("button", { name: "Projets" })).toHaveAttribute("aria-current", "page");
});

test("the Settings table of contents follows the sections", async ({ page }) => {
  await page.goto("/?view=settings");
  const toc = page.getByRole("navigation", { name: "Sections des réglages" });
  await expect(toc).toBeVisible();
  await expect(toc.getByRole("button", { name: "Général" })).toHaveAttribute("aria-current", "true");
  await toc.getByRole("button", { name: "Machine" }).click();
  await expect(toc.getByRole("button", { name: "Machine" })).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#reglages-machine")).toBeInViewport();
});

test("the Settings choice list is keyboard-driven", async ({ page }) => {
  await page.goto("/?view=settings");
  const trigger = page.getByRole("button", { name: "Confirmations" });
  await expect(trigger).toHaveText("Demander");
  // Late images, as under load: keys typed right away must go to the list, not the button.
  await page.evaluate(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (callback) => setTimeout(() => raf(callback), 200); });
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  const list = page.getByRole("listbox", { name: "Confirmations" });
  await expect(list).toBeVisible();
  await expect(list.getByRole("option", { name: "Demander" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(list).toBeHidden();
  await expect(trigger).toHaveText("Sans confirmation");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
});

test("the sidebar footer fits on one line, Administration included", async ({ page }) => {
  await page.goto("/");
  const row = page.locator(".ny-foot-row");
  await expect(row.locator(".ny-foot-admin")).toBeVisible();
  const tops = await row.evaluate((el) => [...el.children].filter((c) => c.getBoundingClientRect().width).map((c) => Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2)));
  expect(new Set(tops).size, `vertical centers: ${tops}`).toBe(1);
});

test("the top bar keeps the view name whole: the subtitle gives way below 1440 px", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?view=skills");
  const title = page.locator(".ny-topbar-title h2");
  await expect(title).toBeVisible();
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(page.locator(".ny-topbar-title p")).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(page.locator(".ny-topbar-title p")).toBeVisible();
});

test("main pages carry their title in the page header, not in the top bar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const view of ["plans", "missions", "playbooks"]) {
    await page.goto(`/?view=${view}`);
    const title = page.locator(".ny-page-head h1");
    await expect(title).toBeVisible();
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(page.locator(".ny-page-head .nyp-page-title p")).toBeVisible();
    await expect(page.locator(".ny-topbar-title")).toHaveCount(0);
    // Header buttons stay on one line.
    const tall = await page.locator(".ny-topbar-actions > *").evaluateAll((items) => items.filter((el) => el.getBoundingClientRect().height > 40).length);
    expect(tall).toBe(0);
  }
});
