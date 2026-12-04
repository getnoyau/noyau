// SPDX-License-Identifier: AGPL-3.0-only
// Sharing from an agent's menu, and attaching a file from the phone composer's "…" menu without focusing the field first.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";

async function openDemo(page, { theme = "noyau", width = 1280, height = 800, path = "/" } = {}) {
  await page.setViewportSize({ width, height });
  await seedDemo(page, { theme, tourSeen: true });
  await page.goto(path);
  await expect(page.locator(".content")).toBeVisible();
}

for (const theme of ["noyau", "light"]) {
  test(`share: "Partager" under "Changer de projet" opens the project share, ${theme}`, async ({ page }) => {
    await openDemo(page, { theme });
    const row = page.locator('.ny-sidebar [data-thread-id="demo-atlas-a11y"]').first();
    await row.click({ button: "right" });
    const menu = page.locator(".ny-thread-menu");
    const items = menu.getByRole("menuitem");
    const labels = await items.allInnerTexts();
    const project = labels.findIndex((label) => /Changer de projet|Rattacher à un projet/.test(label));
    expect(labels[project + 1]).toMatch(/^Partager/);
    await menu.getByRole("menuitem", { name: /^Partager/ }).click();
    const dialog = page.locator(".nysh-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Projet entier");
    expect(await auditUi(page, { scope: ".nysh-dialog" })).toEqual([]);
  });
}

for (const theme of ["noyau", "light"]) {
  test(`phone: "..." lets you attach a file without touching the field, ${theme}`, async ({ page }) => {
    await openDemo(page, { theme, width: 390, height: 844, path: "/?demo=1&session=demo-atlas-checkout" });
    const more = page.locator(".agent-chat-more-tools").first();
    await expect(more).toBeVisible({ timeout: 15000 });
    await more.click();
    const attach = page.locator(".agent-chat-tools-panel .ny-cs-tile", { hasText: /^Fichier$/ });
    await expect(attach).toBeVisible();
    expect(await auditUi(page, { scope: ".agent-chat-tools-panel", touchMin: 36 })).toEqual([]);
    await attach.locator("input[type=file]").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
    await expect(page.locator(".agent-chat-tools-panel")).toBeHidden();
    await expect(page.locator(".agent-conversation")).toContainText("notes.txt");
  });
}
