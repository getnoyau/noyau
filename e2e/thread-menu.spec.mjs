// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Menu « ••• » d'un fil (src/threads/thread-menu.jsx) : feuille du bas au téléphone, fenêtre ancrée au bureau.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function boot(page) {
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await page.locator(".terminal-toolbar").waitFor();
}

for (const width of [375, 390]) test(`menu du fil en feuille lisible à ${width}px`, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width, height: 812 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
  const page = await ctx.newPage();
  await boot(page);
  await page.getByRole("button", { name: "Actions du fil", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Actions du fil" });
  await expect(sheet).toBeVisible();
  await sheet.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
  const box = await sheet.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(813);

  for (const name of ["Raccourcis", "Agent", "Ce fil", "Conversation"]) await expect(sheet.getByRole("group", { name })).toBeVisible();
  // Agent switch comes first: it is the action used most on a phone.
  await expect(sheet.locator(".ny-tmenu-row:visible").first()).toHaveAccessibleName(/^Changer d’agent/);
  // Chaque action porte un libellé en clair (plus d'icône seule pour changer d'agent).
  await expect(sheet.getByRole("button", { name: /^Changer d’agent/ })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^Mémoire de l’agent/ })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^Contexte/ })).toContainText("% libre");

  // Cibles tactiles d'au moins 44 px, aucun libellé qui déborde de sa ligne.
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

  // Moteur : liste native du système qui couvre toute la ligne, quota restant en clair.
  const picker = sheet.getByLabel("Fournisseur");
  await expect(picker).toBeVisible();
  const pickerBox = await picker.boundingBox();
  expect(pickerBox.height).toBeGreaterThanOrEqual(44);
  expect(pickerBox.width).toBeGreaterThan(width - 40);
  await expect(picker.locator("option").first()).toContainText("% de quota restant");

  // Sous-page Contexte puis retour, et la feuille se ferme d'un toucher hors d'elle.
  await sheet.getByRole("button", { name: /^Contexte/ }).click();
  await expect(sheet.getByText("du contexte encore libre")).toBeVisible();
  await sheet.getByRole("button", { name: "Retour" }).click();
  await expect(sheet.getByRole("group", { name: "Agent" })).toBeVisible();
  await page.mouse.click(width / 2, 20);
  await expect(sheet).toHaveCount(0);
  await ctx.close();
});

test("menu du fil ancré au bureau, moteur en sous-page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await boot(page);
  const trigger = page.getByLabel("Actions de l’agent");
  await trigger.click();
  const menu = page.getByRole("dialog", { name: "Actions du fil" });
  await expect(menu).toBeVisible();
  // Au bureau, les actions déjà présentes dans la barre ne sont pas répétées.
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
