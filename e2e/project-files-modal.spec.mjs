// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { WIDE_VIEWPORT } from "./helpers/devices.mjs";
import { openProjectFiles } from "./helpers/open-project-files.mjs";
import { seedDemo } from "./helpers/storage.mjs";

// « Fichiers du projet » window opened from a thread (demo, Atlas project): fixed size, aligned columns, selection + trash, Escape.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function openModal(page, { phone = false, theme = "noyau" } = {}) {
  await seedDemo(page, { theme });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  // Phone: the files tile lives in the thread « ⋯ » menu.
  const opener = page.locator(phone ? '[data-tour="thread-more"]:visible' : '[data-tour="files"]:visible');
  await expect(opener.first()).toBeVisible();
  // The demo answers immediately: we delay the list to see the loading state.
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = (input, init) => (/\/files$/.test(String(input?.url || input)) ? new Promise((resolve) => setTimeout(resolve, 600)).then(() => original(input, init)) : original(input, init));
  });
  await openProjectFiles(page);
  return page.locator(".agent-project-files-modal");
}

test("desktop: same size before and after loading, aligned columns, selection then trash", async ({ page }) => {
  await page.setViewportSize(WIDE_VIEWPORT);
  const modal = await openModal(page);
  await expect(modal.locator(".project-file-skeleton").first()).toBeVisible();
  const opened = await modal.boundingBox();
  await expect(modal.locator(".project-file-item:not(.project-file-skeleton):not(.project-folder-item)")).toHaveCount(8);
  await expect(modal.locator(".project-file-skeleton")).toHaveCount(0);
  const loaded = await modal.boundingBox();
  for (const key of ["x", "y", "width", "height"]) expect(Math.abs(loaded[key] - opened[key])).toBeLessThan(1);

  // Header and rows on the same grid.
  const edges = (selector) => modal.locator(selector).evaluateAll((nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return { left: Math.round(box.left), right: Math.round(box.right) }; }));
  for (const column of [".project-file-size", ".project-file-date"]) {
    const rights = new Set((await edges(column)).map((edge) => edge.right));
    expect(rights.size, column).toBe(1);
  }
  const lefts = new Set((await edges(".project-file-info")).map((edge) => edge.left));
  expect(lefts.size).toBe(1);

  await modal.getByRole("checkbox", { name: "Sélectionner checkout.js" }).check();
  // A selection in progress: a click on a row ticks it instead of opening the preview.
  await modal.locator(".project-file-item", { hasText: "tarifs-2027.csv" }).locator(".project-file-name").click();
  await expect(modal.locator(".project-files-selectbar strong")).toHaveText("2 sélectionnés");
  await modal.getByRole("button", { name: "Mettre à la corbeille" }).click();
  await expect(modal.locator(".pf-toast")).toContainText("2 fichiers mis à la corbeille");
  await expect(modal.locator(".project-files-selectbar")).toHaveCount(0);
  await expect(modal.locator(".project-file-item", { hasText: "checkout.js" })).toHaveCount(0);
  await expect(modal.locator(".project-file-item", { hasText: "notes-de-lancement.md" })).toBeVisible();
  await modal.getByRole("button", { name: /^Corbeille/ }).click();
  await expect(modal.locator(".pf-trash")).toContainText("checkout.js");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
});

test("phone 375 px: fixed-size sheet, nothing overflows", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  const modal = await openModal(page, { phone: true, theme: "light" });
  await expect(modal.locator(".project-file-skeleton").first()).toBeVisible();
  const opened = await modal.boundingBox();
  await expect(modal.locator(".project-file-item:not(.project-file-skeleton):not(.project-folder-item)")).toHaveCount(8);
  const loaded = await modal.boundingBox();
  expect(Math.abs(loaded.height - opened.height)).toBeLessThan(1);
  expect(loaded.x).toBeGreaterThanOrEqual(0);
  expect(loaded.x + loaded.width).toBeLessThanOrEqual(375.5);
  const overflow = await modal.evaluate((el) => {
    const right = el.getBoundingClientRect().right;
    const outside = [...el.querySelectorAll("*")].filter((node) => node.getBoundingClientRect().right > right + 0.5 && node.getClientRects().length && !node.closest(".pf-chips"));
    return { scroll: el.querySelector(".project-files").scrollWidth - el.querySelector(".project-files").clientWidth, outside: outside.map((node) => node.className).slice(0, 5) };
  });
  expect(overflow.scroll).toBeLessThanOrEqual(1);
  expect(overflow.outside).toEqual([]);
  // The filters scroll within their band, without pushing the sheet.
  expect(await modal.locator(".pf-chips").evaluate((el) => getComputedStyle(el).overflowX)).toBe("auto");
  expect(await modal.locator(".pf-chips").evaluate((el) => { el.scrollTop = 20; return { moved: el.scrollTop, overflow: el.scrollHeight - el.clientHeight, y: getComputedStyle(el).overflowY }; })).toEqual({ moved: 0, overflow: 0, y: "hidden" });
  await modal.getByRole("button", { name: "Sélectionner", exact: true }).click();
  await modal.locator(".project-file-item", { hasText: "checkout.js" }).locator(".project-file-name").click();
  await expect(modal.locator(".project-files-selectbar strong")).toHaveText("1 sélectionné");
  const bar = await modal.locator(".project-files-selectbar").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(bar).toBeLessThanOrEqual(1);
  await context.close();
});
