// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Aperçu de fichier sur les données de démonstration (projet Atlas, onglet Fichiers).
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function openFiles(page, theme = "noyau") {
  await page.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value); }, theme);
  await page.goto("/?demo=1&view=projects");
  await page.locator(".content").getByText("Atlas").first().click();
  await page.locator(".pw-tabs button").filter({ hasText: "Fichiers" }).first().click();
  await expect(page.locator(".project-file-item:not(.project-folder-item)")).toHaveCount(8);
}

test("bureau : clic sur la ligne, Markdown rendu, code et numéros côte à côte, retour à la ligne", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFiles(page, "light");
  // Le milieu de la carte (au-dessus des boutons) ouvre l'aperçu.
  await page.locator(".project-file-item").filter({ hasText: "notes-de-lancement.md" }).locator(".project-file-name").click();
  const modal = page.locator(".project-file-preview-modal");
  await expect(modal.locator(".project-file-preview-markdown h1")).toHaveText("Lancement d'Atlas 2.0");
  await expect(modal.locator(".project-file-preview-markdown table")).toBeVisible();
  // Nom lisible en thème clair : pas blanc sur fond blanc.
  const nameColor = await modal.locator(".ny-modal-title").evaluate((el) => getComputedStyle(el).color);
  expect(nameColor).not.toBe("rgb(255, 255, 255)");
  await modal.getByRole("button", { name: "Source" }).click();
  await expect(modal.locator(".project-file-preview-code")).toContainText("# Lancement");

  // Liste triée par date : checkout.js précède notes-de-lancement.md.
  await modal.locator(".project-file-preview-nav-btn").first().click();
  await expect(modal.locator(".ny-modal-title")).toHaveText("checkout.js");
  await expect(modal.locator(".project-file-preview-code")).toContainText("paymentSheet");
  const gutter = await modal.locator(".project-file-preview-line-numbers").boundingBox();
  const code = await modal.locator(".project-file-preview-code").boundingBox();
  expect(code.x).toBeGreaterThanOrEqual(gutter.x + gutter.width - 1);
  expect(Math.abs(code.y - gutter.y)).toBeLessThan(2);
  const whiteSpace = () => modal.locator(".project-file-preview-code").evaluate((el) => getComputedStyle(el).whiteSpace);
  expect(await whiteSpace()).toBe("pre");
  await modal.getByRole("button", { name: "Retour à la ligne" }).click();
  expect(await whiteSpace()).toBe("pre-wrap");
});

test("téléphone : en-tête sur une ligne, code replié dans l'écran", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 812 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await openFiles(page);
  await page.locator(".project-file-item").filter({ hasText: "checkout.js" }).locator(".project-file-name").click();
  const modal = page.locator(".project-file-preview-modal");
  await expect(modal.locator(".project-file-preview-code")).toBeVisible();
  const title = await modal.locator(".ny-modal-titles").boundingBox();
  const actions = await modal.locator(".project-file-preview-actions").boundingBox();
  expect(Math.abs(actions.y - title.y)).toBeLessThan(title.height);
  const overflow = await modal.locator(".project-file-preview-code-container").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await context.close();
});
