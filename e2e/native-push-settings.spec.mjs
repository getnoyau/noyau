// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { onPageError } from "./helpers/page-errors.mjs";

// Settings > Notifications (iPhone app): registered, to enable or relay unavailable, says it clearly.
test.use({ locale: "fr-FR", serviceWorkers: "block" });

// Same order as the harness: rows must stay direct children of .settings-list for the settings CSS.
const CASES = ["registered", "inactive", "unpaired", "offline", "checking"];
const row = (page, key) => page.locator(".settings-list > article.setting-push-row").nth(CASES.indexOf(key));

test("push row names the state and what to do for each case", async ({ page }) => {
  const errors = []; onPageError(page, (error) => errors.push(error.message));
  await page.goto("/e2e/native-push-settings.html");
  await expect(row(page, "registered").locator("b")).toHaveText("Inscrit");
  await expect(row(page, "registered")).toContainText("reçoit les alertes même app fermée");
  await expect(row(page, "registered").getByRole("button")).toHaveText("Tester notification");
  await expect(row(page, "inactive").locator("b")).toHaveText("À activer");
  await expect(row(page, "inactive").getByRole("button")).toHaveText("Activer alertes");
  await expect(row(page, "unpaired").locator("b")).toHaveText("Relais indisponible");
  await expect(row(page, "unpaired")).toContainText("Administration › Noyau Connect");
  await expect(row(page, "unpaired")).toContainText("Alertes locales actives");
  await expect(row(page, "offline")).toContainText("hors ligne");
  await expect(row(page, "checking").getByRole("button")).toHaveCount(0);
  await row(page, "inactive").getByRole("button").click();
  expect(await page.evaluate(() => window.clicks)).toEqual(["inactive"]);
  const colors = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-push-state]")].map((chip) => [chip.dataset.pushState, getComputedStyle(chip).color])));
  expect(new Set([colors.registered, colors.inactive, colors.unavailable]).size).toBe(3);
  expect(errors).toEqual([]);
});

for (const [width, height] of [[1280, 800], [390, 844]]) for (const theme of ["noyau", "light"]) {
  test(`push row ergonomics ${width}px ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`/e2e/native-push-settings.html?theme=${theme}`);
    await expect(row(page, "registered")).toBeVisible();
    expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
    // The panel clips its content: check chip and button stay inside the row and the chip on one line.
    const outside = await page.evaluate(() => [...document.querySelectorAll(".setting-push-row")].flatMap((article) => { const box = article.getBoundingClientRect(); return [...article.querySelectorAll(".setting-push-actions > *")].filter((item) => { const r = item.getBoundingClientRect(); return r.right > box.right + 0.5 || r.left < box.left - 0.5 || item.tagName === "B" && r.height > 24; }).map((item) => item.textContent); }));
    expect(outside).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`push-settings-${width}-${theme}.png`), fullPage: true });
  });
}

test("push row in English keeps chips and buttons inside the phone row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/e2e/native-push-settings.html?lang=en");
  await expect(row(page, "unpaired").locator("b")).toHaveText("Relay unavailable");
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
  await page.screenshot({ path: test.info().outputPath("push-settings-390-en.png"), fullPage: true });
});
