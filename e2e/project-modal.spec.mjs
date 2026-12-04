// SPDX-License-Identifier: AGPL-3.0-only
// New project dialog: source cards and options pass the UI audit at desktop and phone widths, both themes.
import { test, expect } from "@playwright/test";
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
