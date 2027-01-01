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
