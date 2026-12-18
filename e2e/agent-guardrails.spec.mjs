// SPDX-License-Identifier: AGPL-3.0-only
// Project guardrails in the project dialog: preset, secret protection and finishing rules, saved and read back.
// The UI audit passes at desktop and phone widths, both themes.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Let the dialog finish opening before the capture.
const MODAL_SETTLE_MS = 300;

// From the project list the first time; after a save the project page stays open.
async function openProjectDialog(page, phone) {
  const head = page.locator(".pw-head");
  if (!(await head.isVisible())) await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click();
  if (phone) {
    await head.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("dialog", { name: "Project actions for Atlas" }).getByRole("button", { name: "Edit", exact: true }).click();
  } else await head.getByRole("button", { name: "Edit", exact: true }).click();
  const modal = page.locator(".project-modal");
  await expect(modal).toBeVisible();
  return modal;
}

for (const [w, h] of [[1280, 860], [390, 844]]) for (const theme of ["dark", "light"]) test(`project guardrails ${w} ${theme}`, async ({ page }) => {
  // The first load compiles the app in the dev server.
  test.setTimeout(120_000);
  const phone = w < 760;
  await page.setViewportSize({ width: w, height: h });
  await seedStorage(page, { demo: true, lang: "en" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`/?demo=1&view=projects${theme === "light" ? "&theme=light" : ""}`);

  let modal = await openProjectDialog(page, phone);
  const section = modal.getByTestId("project-guardrails-section");
  await section.locator("summary").click();
  const fields = section.getByTestId("project-guardrails");
  await expect(fields.getByRole("radio", { name: /^Auto/ })).toBeChecked();
  await expect(fields.getByRole("radio", { name: /^Ask me first/ })).toBeChecked();
  await expect(fields.getByTestId("guardrails-own-stop-hook")).toContainText("own Stop hook");

  const review = fields.getByTestId("guardrails-auto-mode");
  await review.getByRole("textbox", { name: "Always allowed" }).fill("Restarting containers on staging\nPublishing the preview site");
  await review.getByRole("textbox", { name: "Never, even if I ask" }).fill("Writing to the production database");
  // Atlas predates presets: Claude's auto mode stays off until it is turned on here.
  const native = review.getByRole("checkbox", { name: /Use Claude's auto mode/ });
  await expect(native).not.toBeChecked();
  await expect(review).toContainText("created before presets");
  await native.check();
  await expect(review).not.toContainText("created before presets");
  await review.scrollIntoViewIfNeeded();
  await page.waitForTimeout(MODAL_SETTLE_MS);
  await page.screenshot({ path: shotPath(`agent-guardrails-auto-${w}-${theme}.png`), fullPage: true });
  expect(await auditUi(page, { scope: ".project-modal", touchMin: phone ? 40 : 36 })).toEqual([]);

  await fields.getByRole("radio", { name: /^Safe/ }).check();
  await expect(review).toHaveCount(0);
  await fields.getByRole("radio", { name: /^Let agents read them/ }).check();
  await fields.getByRole("checkbox", { name: "Run the tests of the files it changed" }).check();
  await fields.getByRole("checkbox", { name: "Bump the version and add a changelog entry" }).check();
  await fields.getByRole("textbox", { name: "Commands that must succeed (one per line)" }).fill("npm run lint\nnpm run typecheck");
  await section.scrollIntoViewIfNeeded();
  await page.waitForTimeout(MODAL_SETTLE_MS);
  await page.screenshot({ path: shotPath(`agent-guardrails-${w}-${theme}.png`), fullPage: true });
  expect(await auditUi(page, { scope: ".project-modal", touchMin: phone ? 40 : 36 })).toEqual([]);

  await modal.getByRole("button", { name: "Save", exact: true }).click();
  await expect(modal).toHaveCount(0);

  modal = await openProjectDialog(page, phone);
  await modal.getByTestId("project-guardrails-section").locator("summary").click();
  const saved = modal.getByTestId("project-guardrails");
  await expect(saved.getByRole("radio", { name: /^Safe/ })).toBeChecked();
  await expect(saved.getByRole("radio", { name: /^Let agents read them/ })).toBeChecked();
  await expect(saved.getByRole("checkbox", { name: "Run the tests of the files it changed" })).toBeChecked();
  await expect(saved.getByRole("checkbox", { name: "Build the app when the interface changed" })).not.toBeChecked();
  await expect(saved.getByRole("textbox", { name: "Commands that must succeed (one per line)" })).toHaveValue("npm run lint\nnpm run typecheck");
  await saved.getByRole("radio", { name: /^Auto/ }).check();
  await expect(saved.getByRole("textbox", { name: "Always allowed" })).toHaveValue("Restarting containers on staging\nPublishing the preview site");
  await expect(saved.getByRole("textbox", { name: "Never, even if I ask" })).toHaveValue("Writing to the production database");
  expect(errors).toEqual([]);
});
