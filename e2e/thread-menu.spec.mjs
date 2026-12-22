// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// "•••" menu of a thread (apps/web/src/threads/thread-menu.jsx): bottom sheet on phone, anchored window on desktop.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function boot(page) {
  await seedStorage(page, { demo: true });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await page.locator(".terminal-toolbar").waitFor();
}

for (const width of [375, 390]) test(`thread menu as a readable sheet at ${width}px`, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width, height: 812 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
  const page = await ctx.newPage();
  await boot(page);
  await page.getByRole("button", { name: "Actions du fil", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Actions du fil" });
  await expect(sheet).toBeVisible();
  await waitForAnimations(sheet, { subtree: false });
  const box = await sheet.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(813);

  for (const name of ["Raccourcis", "Agent", "Ce fil", "Conversation"]) await expect(sheet.getByRole("group", { name })).toBeVisible();
  // Agent switch comes first: it is the action used most on a phone.
  await expect(sheet.locator(".ny-tmenu-row:visible").first()).toHaveAccessibleName(/^Changer d’agent/);
  // Each action has a plain label (no icon alone to switch agent anymore).
  await expect(sheet.getByRole("button", { name: /^Changer d’agent/ })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^Mémoire de l’agent/ })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^Contexte/ })).toContainText("% libre");

  // Touch targets of at least 44 px, no label overflowing its row.
  const rows = await sheet.locator(".ny-tmenu-row:visible").evaluateAll((items) => items.map((row) => {
    const label = row.querySelector(".ny-tmenu-label");
    return { text: row.textContent.trim(), height: row.getBoundingClientRect().height, right: row.getBoundingClientRect().right, wraps: label ? label.scrollWidth > label.clientWidth + 1 : false };
  }));
  expect(rows.length).toBeGreaterThan(8);
  for (const row of rows) {
    expect(row.height, row.text).toBeGreaterThanOrEqual(44);
    expect(row.right, row.text).toBeLessThanOrEqual(width + 1);
    expect(row.wraps, row.text).toBe(false);
  }

  // Engine: native system list covering the whole row, remaining quota in plain text.
  const picker = sheet.getByLabel("Fournisseur");
  await expect(picker).toBeVisible();
  const pickerBox = await picker.boundingBox();
  expect(pickerBox.height).toBeGreaterThanOrEqual(44);
  expect(pickerBox.width).toBeGreaterThan(width - 40);
  await expect(picker.locator("option").first()).toContainText("% de quota restant");

  // Contexte sub-page then back, and the sheet closes with a tap outside it.
  await sheet.getByRole("button", { name: /^Contexte/ }).click();
  await expect(sheet.getByText("du contexte encore libre")).toBeVisible();
  await sheet.getByRole("button", { name: "Retour" }).click();
  await expect(sheet.getByRole("group", { name: "Agent" })).toBeVisible();
  await page.mouse.click(width / 2, 20);
  await expect(sheet).toHaveCount(0);
  await ctx.close();
});

test("thread menu anchored on desktop, engine in a sub-page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await boot(page);
  const trigger = page.getByLabel("Actions de l’agent");
  await trigger.click();
  const menu = page.getByRole("dialog", { name: "Actions du fil" });
  await expect(menu).toBeVisible();
  // On desktop, actions already in the bar are not repeated.
  await expect(menu.getByRole("button", { name: /^Changements/ })).toBeHidden();
  await expect(menu.getByRole("button", { name: /^Afficher (le terminal|la conversation)/ })).toBeHidden();
  await expect(menu.getByRole("button", { name: /Échanges entre agents/ })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Changer d’agent/ })).toBeHidden();
  const [menuBox, triggerBox] = [await menu.boundingBox(), await trigger.boundingBox()];
  expect(Math.abs(menuBox.x + menuBox.width - (triggerBox.x + triggerBox.width))).toBeLessThanOrEqual(2);
  expect(menuBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);

  await menu.getByRole("button", { name: /^Moteur/ }).click();
  const choices = menu.getByRole("radiogroup", { name: "Moteur" });
  await expect(choices.getByRole("radio")).toHaveCount(3);
  await expect(choices.getByRole("radio", { checked: true })).toContainText("Claude");
  await page.keyboard.press("Escape");
  await expect(menu.getByRole("group", { name: "Agent" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
