// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedDemo } from "./helpers/storage.mjs";

// File preview on demo data (Atlas project, Fichiers tab).
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function openFiles(page, theme = "noyau") {
  await seedDemo(page, { theme });
  await page.goto("/?demo=1&view=projects");
  await page.locator(".content").getByText("Atlas").first().click();
  await page.locator(".pw-tabs button").filter({ hasText: "Fichiers" }).first().click();
  await expect(page.locator(".project-file-item:not(.project-folder-item)")).toHaveCount(8);
}

test("desktop: click on the row, rendered Markdown, code and line numbers side by side, wrapping", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFiles(page, "light");
  // The middle of the card (above the buttons) opens the preview.
  await page.locator(".project-file-item").filter({ hasText: "notes-de-lancement.md" }).locator(".project-file-name").click();
  const modal = page.locator(".project-file-preview-modal");
  await expect(modal.locator(".project-file-preview-markdown h1")).toHaveText("Lancement d'Atlas 2.0");
  await expect(modal.locator(".project-file-preview-markdown table")).toBeVisible();
  // Readable name in light theme: not white on white.
  const nameColor = await modal.locator(".ny-modal-title").evaluate((el) => getComputedStyle(el).color);
  expect(nameColor).not.toBe("rgb(255, 255, 255)");
  await modal.getByRole("button", { name: "Source" }).click();
  await expect(modal.locator(".project-file-preview-code")).toContainText("# Lancement");

  // List sorted by date: checkout.js comes before notes-de-lancement.md.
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

