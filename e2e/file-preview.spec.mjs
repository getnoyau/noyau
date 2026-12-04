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

test("phone: single-line header, code folded within the screen", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 812 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await openFiles(page);
  await page.locator(".project-file-item").filter({ hasText: "checkout.js" }).locator(".project-file-name").click();
  const modal = page.locator(".project-file-preview-modal");
  await expect(modal.locator(".project-file-preview-code")).toBeVisible();
  // The sheet slides in: measure once it has settled, or the two boxes come from different frames.
  await page.waitForFunction(() => document.querySelector(".ny-modal")?.getAnimations().every((animation) => animation.playState !== "running"));
  const title = await modal.locator(".ny-modal-titles").boundingBox();
  const actions = await modal.locator(".project-file-preview-actions").boundingBox();
  expect(Math.abs(actions.y - title.y)).toBeLessThan(title.height);
  const overflow = await modal.locator(".project-file-preview-code-container").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  // A long name wraps inside its column and never slides under the previous/next buttons.
  await modal.locator(".ny-modal-title").evaluate((el) => { el.textContent = "noyau-connect-apres-390-sombre-exterieur.png"; });
  const name = await modal.locator(".ny-modal-title").boundingBox();
  const tools = await modal.locator(".project-file-preview-tools").boundingBox();
  expect(name.x + name.width).toBeLessThanOrEqual(tools.x);
  expect(await modal.locator(".ny-modal-titles").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await context.close();
});
