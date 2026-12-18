// SPDX-License-Identifier: AGPL-3.0-only
// New project dialog: source cards and options pass the UI audit at desktop and phone widths, both themes.
import { test, expect } from "@playwright/test";
import { onPageError } from "./helpers/page-errors.mjs";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Let the dialog finish opening before the capture.
const MODAL_SETTLE_MS = 300;
// Let the repository list replace its loading text before the audit.
const REPO_LIST_LOAD_MS = 800;

for (const [w, h] of [[1280, 860], [390, 844]]) for (const theme of ["dark", "light"]) test(`nouveau projet ${w} ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h });
  await seedStorage(page, { demo: true });
  await page.goto(`/?demo=1${theme === "light" ? "&theme=light" : ""}`);
  const modal = page.locator(".project-modal");
  // The app listens for the event only once it has booted: send it again until the dialog shows.
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:create", { detail: { kind: "project" } })));
    await expect(modal).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await page.waitForTimeout(MODAL_SETTLE_MS);
  await page.screenshot({ path: shotPath(`project-modal-${w}-${theme}-folder.png`) });
  const a = await auditUi(page, { scope: ".project-modal", touchMin: w < 760 ? 40 : 36 });
  await modal.getByRole("radio", { name: /Depuis un dépôt/ }).click();
  await page.waitForTimeout(REPO_LIST_LOAD_MS);
  await page.screenshot({ path: shotPath(`project-modal-${w}-${theme}-repo.png`) });
  const b = await auditUi(page, { scope: ".project-modal", touchMin: w < 760 ? 40 : 36 });
  expect([...a, ...b]).toEqual([]);
});

// Project window logo picker (the shared image grid): open, search, pick, save, and the project shows the new logo.
for (const [w, h] of [[1280, 860], [390, 844]]) for (const theme of ["dark", "light"]) test(`project logo picker ${w} ${theme}`, async ({ page }) => {
  const phone = w < 760;
  await page.setViewportSize({ width: w, height: h });
  await seedStorage(page, { demo: true, lang: "en" });
  const errors = [];
  onPageError(page, (error) => errors.push(error.message));
  await page.goto(`/?demo=1&view=projects${theme === "light" ? "&theme=light" : ""}`);
  await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click();
  const head = page.locator(".pw-head");
  const headLogo = head.locator(".project-logo img");
  const before = await headLogo.getAttribute("src");
  if (phone) {
    await head.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("dialog", { name: "Project actions for Atlas" }).getByRole("button", { name: "Edit", exact: true }).click();
  } else await head.getByRole("button", { name: "Edit", exact: true }).click();
  const modal = page.locator(".project-modal");
  await expect(modal).toBeVisible();
  await expect(modal.locator(".project-logo-details strong")).toHaveText("Automatic logo");

  await modal.getByRole("button", { name: "Change…" }).click();
  const thumbs = modal.locator(".project-logo-thumb-btn");
  await expect(thumbs).toHaveCount(3);
  await modal.getByRole("searchbox", { name: "Filter project images…" }).fill("mono");
  await expect(thumbs).toHaveCount(1);
  await thumbs.first().click();
  await expect(thumbs.first()).toHaveAttribute("aria-pressed", "true");
  await expect(modal.locator(".project-logo-details strong")).toHaveText("Custom logo selected");
  await expect(modal.locator(".project-logo-details small")).toHaveText("mark-mono.svg");
  // The label is shown whole, never cut beside the buttons.
  expect(await modal.locator(".project-logo-details strong").evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expect(modal.locator(".project-logo-thumb-btn img")).toBeVisible();
  await page.waitForTimeout(MODAL_SETTLE_MS);
  await page.screenshot({ path: shotPath(`project-logo-picker-${w}-${theme}.png`) });
  expect(await auditUi(page, { scope: ".project-modal", touchMin: phone ? 40 : 36 })).toEqual([]);

  await modal.getByRole("button", { name: "Save", exact: true }).click();
  await expect(modal).toHaveCount(0);
  // The project's header now shows the picked image.
  await expect.poll(async () => decodeURIComponent((await headLogo.getAttribute("src")) || "")).toContain('stroke="#f4f7f2"');
  expect(await headLogo.getAttribute("src")).not.toBe(before);
  expect(errors).toEqual([]);
});
