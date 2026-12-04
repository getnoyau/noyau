// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedDemo } from "./helpers/storage.mjs";
import { openProjectFiles } from "./helpers/open-project-files.mjs";

// Redesigned shared files (demo, Atlas project): counted filters, search, sort, remembered view, add, paste, trash.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function openFiles(page, { phone = false, theme = "noyau" } = {}) {
  await seedDemo(page, { theme });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await openProjectFiles(page);
  const modal = page.locator(".agent-project-files-modal");
  await expect(modal.locator(".project-file-item:not(.project-folder-item):not(.project-file-skeleton)")).toHaveCount(8);
  return modal;
}

const names = (modal) => modal.locator(".project-file-item:not(.project-folder-item) .project-file-name").allInnerTexts();

test("desktop: header, counted filters, accent-insensitive search, sort, remembered grid view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const modal = await openFiles(page);
  await expect(modal.locator(".pf-title")).toContainText(/10 fichiers · [\d.]+ Mo · 1 dossier/);

  const chips = modal.getByRole("group", { name: "Filtrer par type" });
  await expect(chips.getByRole("button", { name: /Tout\s*10/ })).toHaveAttribute("aria-pressed", "true");
  await chips.getByRole("button", { name: /Images\s*3/ }).click();
  // A filter searches the whole project, folders included.
  expect((await names(modal)).sort()).toEqual(["capture-accueil.svg", "logo-atlas.svg", "maquette-paiement.svg"].sort());
  await chips.getByRole("button", { name: /Archives\s*1/ }).click();
  await expect(modal.locator(".project-file-item:not(.project-folder-item)")).toHaveCount(1);
  await chips.getByRole("button", { name: /Tout/ }).click();

  const search = modal.getByRole("searchbox", { name: "Rechercher un fichier" });
  await search.fill("NOTES lancement");
  await expect(modal.locator(".project-file-item:not(.project-folder-item)")).toHaveCount(1);
  await search.fill("zzz");
  await expect(modal.locator(".pf-empty")).toContainText("Aucun fichier ne correspond à « zzz »");
  await modal.getByRole("button", { name: "Effacer la recherche" }).click();
  await expect(search).toHaveValue("");

  await modal.getByRole("button", { name: /^Trier par/ }).click();
  await page.getByRole("menuitemradio", { name: /Taille/ }).click();
  await expect(modal.getByRole("button", { name: /^Trier par taille/ })).toBeVisible();
  expect((await names(modal))[0]).toBe("build-ios-2.0.zip");
  // Escape closes the menu, not the window.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitemradio", { name: /Taille/ })).toHaveCount(0);
  await expect(modal).toBeVisible();
  // Column header: a click reverses the order.
  await modal.locator(".pf-columns").getByRole("button", { name: /Taille/ }).click();
  expect((await names(modal)).at(-1)).toBe("build-ios-2.0.zip");

  await modal.getByRole("button", { name: "Vue grille" }).click();
  await expect(modal.locator(".project-files")).toHaveClass(/view-grid/);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Fichiers du projet", exact: true }).first().click();
  await expect(page.locator(".agent-project-files-modal .project-files")).toHaveClass(/view-grid/);
  await expect(page.getByRole("button", { name: /^Trier par taille, plus petits d.abord/i })).toBeVisible();
});

test("desktop: add through the button, empty paste explained, trash then restore", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const modal = await openFiles(page);
  await expect(modal.getByRole("button", { name: "Glisse des fichiers ici ou clique pour les choisir" })).toBeVisible();

  await modal.locator(".pf input[type=file]:not([accept])").setInputFiles({ name: "devis-final.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 devis") });
  await expect(modal.locator(".pf-toast")).toContainText("« devis-final.pdf » ajouté");
  await expect(modal.locator(".project-file-item", { hasText: "devis-final.pdf" })).toBeVisible();
  await expect(modal.locator(".pf-title")).toContainText("11 fichiers");

  // Paste without image or file: message that says what to do, with a button.
  await modal.locator(".project-files").evaluate((el) => { el.focus(); const data = new DataTransfer(); data.setData("text/plain", "bonjour"); el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true })); });
  await expect(modal.locator(".pf-notice")).toContainText("Rien à coller");
  await expect(modal.locator(".pf-notice").getByRole("button", { name: "Choisir des fichiers" })).toBeVisible();

  await modal.getByRole("button", { name: "Mettre devis-final.pdf à la corbeille" }).click();
  await expect(modal.locator(".project-file-item", { hasText: "devis-final.pdf" })).toHaveCount(0);
  await modal.locator(".pf-toast").getByRole("button", { name: "Annuler" }).click();
  await expect(modal.locator(".project-file-item", { hasText: "devis-final.pdf" })).toBeVisible();

  await modal.getByRole("button", { name: "Mettre devis-final.pdf à la corbeille" }).click();
  await modal.getByRole("button", { name: /^Corbeille/ }).click();
  await expect(modal.locator(".pf-trash")).toContainText("30 jours");
  await modal.locator(".pf-trash").getByRole("button", { name: "Restaurer" }).first().click();
  await expect(modal.locator(".pf-toast")).toContainText("restauré");
  await modal.getByRole("button", { name: "Retour aux fichiers" }).click();
  await expect(modal.locator(".project-file-item", { hasText: "devis-final.pdf" })).toBeVisible();
});

for (const width of [375, 390]) {
  test(`phone ${width} px: add from Photos or Fichiers, selection, nothing overflows`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
    const page = await context.newPage();
    const modal = await openFiles(page, { phone: true, theme: "light" });
    await modal.getByRole("button", { name: "Ajouter des fichiers" }).click();
    await expect(page.getByRole("menuitem", { name: /Photos et vidéos/ })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /^Fichiers/ })).toBeVisible();
    await expect(modal.locator(".pf input[type=file][accept='image/*,video/*']")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menuitem", { name: /Photos et vidéos/ })).toHaveCount(0);

    await modal.getByRole("button", { name: "Sélectionner", exact: true }).click();
    await modal.locator(".project-file-item", { hasText: "checkout.js" }).locator(".project-file-name").click();
    await modal.locator(".project-file-item", { hasText: "tarifs-2027.csv" }).locator(".project-file-name").click();
    await expect(modal.locator(".project-files-selectbar strong")).toHaveText("2 sélectionnés");
    // In selection mode, each row keeps a single height.
    const heights = await modal.locator(".project-file-item:not(.project-folder-item)").evaluateAll((rows) => rows.slice(0, 4).map((row) => Math.round(row.getBoundingClientRect().height)));
    expect(Math.max(...heights)).toBeLessThan(70);
    const overflow = await modal.evaluate((el) => {
      const right = el.getBoundingClientRect().right;
      return [...el.querySelectorAll("*")].filter((node) => node.getBoundingClientRect().right > right + 0.5 && node.getClientRects().length && !node.closest(".pf-chips")).map((node) => node.className).slice(0, 5);
    });
    expect(overflow).toEqual([]);
    await context.close();
  });
}
