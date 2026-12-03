// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Fenêtre « Fichiers du projet » ouverte depuis un fil (démo, projet Atlas) : taille fixe, colonnes alignées, sélection + corbeille, Échap.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function openModal(page, { phone = false, theme = "noyau" } = {}) {
  await page.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value); }, theme);
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  const opener = phone ? page.locator(".terminal-page .ny-thread-files:not(.ny-thread-switch)") : page.getByRole("button", { name: "Fichiers du projet", exact: true });
  await expect(opener.first()).toBeVisible();
  // La démo répond tout de suite : on retarde la liste pour voir l'état de chargement.
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = (input, init) => (/\/files$/.test(String(input?.url || input)) ? new Promise((resolve) => setTimeout(resolve, 600)).then(() => original(input, init)) : original(input, init));
  });
  await opener.first().click();
  return page.locator(".agent-project-files-modal");
}

test("bureau : même taille avant et après chargement, colonnes alignées, sélection puis corbeille", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const modal = await openModal(page);
  await expect(modal.locator(".project-file-skeleton").first()).toBeVisible();
  const opened = await modal.boundingBox();
  await expect(modal.locator(".project-file-item:not(.project-file-skeleton):not(.project-folder-item)")).toHaveCount(8);
  await expect(modal.locator(".project-file-skeleton")).toHaveCount(0);
  const loaded = await modal.boundingBox();
  for (const key of ["x", "y", "width", "height"]) expect(Math.abs(loaded[key] - opened[key])).toBeLessThan(1);

  // En-tête et lignes sur la même grille.
  const edges = (selector) => modal.locator(selector).evaluateAll((nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return { left: Math.round(box.left), right: Math.round(box.right) }; }));
  for (const column of [".project-file-size", ".project-file-date"]) {
    const rights = new Set((await edges(column)).map((edge) => edge.right));
    expect(rights.size, column).toBe(1);
  }
  const lefts = new Set((await edges(".project-file-info")).map((edge) => edge.left));
  expect(lefts.size).toBe(1);

  await modal.getByRole("checkbox", { name: "Sélectionner checkout.js" }).check();
  // Une sélection en cours : un clic sur une ligne la coche au lieu d'ouvrir l'aperçu.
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

test("téléphone 375 px : feuille de taille fixe, rien ne déborde", async ({ browser }) => {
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
  // Les filtres défilent dans leur bande, sans pousser la feuille.
  expect(await modal.locator(".pf-chips").evaluate((el) => getComputedStyle(el).overflowX)).toBe("auto");
  expect(await modal.locator(".pf-chips").evaluate((el) => { el.scrollTop = 20; return { moved: el.scrollTop, overflow: el.scrollHeight - el.clientHeight, y: getComputedStyle(el).overflowY }; })).toEqual({ moved: 0, overflow: 0, y: "hidden" });
  await modal.getByRole("button", { name: "Sélectionner", exact: true }).click();
  await modal.locator(".project-file-item", { hasText: "checkout.js" }).locator(".project-file-name").click();
  await expect(modal.locator(".project-files-selectbar strong")).toHaveText("1 sélectionné");
  const bar = await modal.locator(".project-files-selectbar").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(bar).toBeLessThanOrEqual(1);
  await context.close();
});
