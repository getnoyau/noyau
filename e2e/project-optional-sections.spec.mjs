// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// A project without figures, budget or module does not show these tabs; they can be added then removed. Planning is gone for good.
for (const [name, viewport] of [["bureau", DESKTOP_VIEWPORT], ["téléphone", PHONE_VIEWPORT]]) {
  test(`optional sections of a project (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await seedStorage(page, { lang: null, demo: true });
    await page.goto("/?demo=1&view=projects");
    await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click();
    const tabs = page.locator(".pw-tabs");
    await expect(tabs).toBeVisible();
    for (const label of ["Planification", "Planning", "Dashboard", "Rapports", "Budget", "Modules"]) await expect(tabs.getByRole("button", { name: label, exact: true })).toHaveCount(0);
    await expect(page.locator(".pw-tiles")).not.toContainText("décision");
    await expect(page.locator(".pw-tiles")).not.toContainText("budget");

    await page.locator(".pw-tabs-organize").click();
    const editor = page.locator(".pw-layout-editor");
    await editor.getByRole("button", { name: "Afficher Rapports" }).click();
    await expect(editor).not.toContainText(/Planification|Planning/);
    await expect(tabs.getByRole("button", { name: "Rapports", exact: true })).toBeVisible();
    expect(await auditUi(page, { scope: ".pw-layout-editor" })).toEqual([]);
    await editor.getByRole("button", { name: "Terminé" }).click();
    await tabs.getByRole("button", { name: "Rapports", exact: true }).click();
    await expect(page.locator(".nykb .nyp-empty")).toContainText("Pas encore de rapport");
    // Scrolling tab bar on phone: bringing the active tab on screen shifts its content on purpose.
    expect(await auditUi(page, { scope: ".pw-workspace", ignore: [".pw-tabs-frame", ".pw-tabs"] })).toEqual([]);
    await page.screenshot({ path: shotPath(`project-sections-${name}.png`) });

    await page.locator(".pw-tabs-organize").click();
    await editor.getByRole("button", { name: "Masquer Rapports" }).click();
    await expect(tabs.getByRole("button", { name: "Rapports", exact: true })).toHaveCount(0);
  });
}
