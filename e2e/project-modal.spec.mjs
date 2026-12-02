// SPDX-License-Identifier: AGPL-3.0-only
// New project dialog: source cards and options pass the UI audit at desktop and phone widths, both themes.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
for (const [w, h] of [[1280, 860], [390, 844]]) for (const theme of ["dark", "light"]) test(`nouveau projet ${w} ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h });
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); });
  await page.goto(`/?demo=1${theme === "light" ? "&theme=light" : ""}`);
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:create", { detail: { kind: "project" } })));
  const modal = page.locator(".project-modal");
  await expect(modal).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `.data/e2e-results/project-modal-${w}-${theme}-folder.png` });
  const a = await auditUi(page, { scope: ".project-modal", touchMin: w < 760 ? 40 : 36 });
  await modal.getByRole("radio", { name: /Depuis un dépôt/ }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `.data/e2e-results/project-modal-${w}-${theme}-repo.png` });
  const b = await auditUi(page, { scope: ".project-modal", touchMin: w < 760 ? 40 : 36 });
  expect([...a, ...b]).toEqual([]);
});
