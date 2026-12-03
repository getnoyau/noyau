// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// En-tête du fil au bureau : les actions ne recouvrent jamais le nom ; ce qui ne tient pas passe dans « ••• ».
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function boot(page, width, theme = "noyau") {
  await page.setViewportSize({ width, height: 800 });
  await page.addInitScript((theme) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:demo-theme", theme); }, theme);
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await page.locator(".terminal-toolbar .terminal-actions").waitFor();
  await page.waitForTimeout(400);
}

// Contrôles visibles de l'en-tête qui chevauchent le nom, ou qui sortent de la barre.
function overlaps(page) {
  return page.evaluate(() => {
    const bar = document.querySelector(".terminal-toolbar");
    const frame = bar.getBoundingClientRect();
    const name = bar.querySelector(".terminal-identity strong > span").getBoundingClientRect();
    const found = [];
    for (const el of bar.querySelectorAll(".terminal-actions > *")) {
      const box = el.getBoundingClientRect();
      if (!box.width || getComputedStyle(el).visibility === "hidden") continue;
      const label = `${el.className.split(" ")[0] || el.tagName} « ${(el.getAttribute("aria-label") || el.textContent).trim().slice(0, 30)} »`;
      if (box.left < name.right - 1 && box.right > name.left + 1) found.push(`sur le nom : ${label}`);
      if (box.right > frame.right + 1 || box.left < frame.left - 1) found.push(`hors de la barre : ${label}`);
    }
    if (name.width < 40) found.push(`nom illisible (${Math.round(name.width)} px)`);
    return found;
  });
}

// Gabarit commun : même hauteur pour toutes les actions, rangée calée au bord droit, avatar présent.
function layout(page) {
  return page.evaluate(() => {
    const bar = document.querySelector(".terminal-toolbar").getBoundingClientRect();
    const row = [...document.querySelectorAll(".terminal-toolbar .terminal-actions > *")].map((el) => el.matches(".project-inbox, .context-control") ? el.firstElementChild : el).filter((el) => el && el.getBoundingClientRect().width && !el.matches(".terminal-held-pill, .terminal-link-pill"));
    const avatar = document.querySelector(".terminal-toolbar > .agent-icon")?.getBoundingClientRect();
    return { heights: [...new Set(row.map((el) => Math.round(el.getBoundingClientRect().height)))], gap: Math.round(bar.right - Math.max(...row.map((el) => el.getBoundingClientRect().right))), count: row.length, avatar: Boolean(avatar?.width) };
  });
}

for (const width of [768, 820, 1024, 1280, 1440, 1920]) for (const theme of ["noyau", "light"]) {
  test(`en-tête du fil à ${width}px (${theme}) : rien sur le nom, rien hors cadre, même gabarit`, async ({ page }) => {
    await boot(page, width, theme);
    expect(await overlaps(page)).toEqual([]);
    const box = await layout(page);
    expect(box.heights).toEqual([36]);
    expect(box.gap).toBeLessThanOrEqual(24);
    expect(box.count).toBeLessThanOrEqual(6);
    expect(box.avatar).toBe(true);
    if (theme === "noyau" && [1024, 1440].includes(width)) await page.locator(".terminal-toolbar").screenshot({ path: `.data/captures/entete-fil-${width}.png` });
  });
}

for (const width of [1024, 1920]) {
  test(`menu « ••• » à ${width}px : ancré sous le bouton, dans l'écran, avec Échanges et Carte`, async ({ page }) => {
    await boot(page, width);
    await expect(page.locator(".terminal-actions").getByRole("button", { name: "Échanges entre agents" })).toHaveCount(0);
    const trigger = page.locator(".terminal-actions").getByRole("button", { name: "Actions de l’agent" });
    await trigger.click();
    const menu = page.getByRole("dialog", { name: "Actions du fil" });
    await expect(menu.getByRole("button", { name: /Échanges entre agents/ })).toBeVisible();
    await expect(menu.getByRole("button", { name: /Carte du projet/ })).toBeVisible();
    await expect(menu.getByRole("button", { name: /Réglages de l'agent/ })).toBeVisible();
    await expect(menu.getByRole("button", { name: /Navigateur intégré/ })).toBeVisible();
    const [t, m] = [await trigger.boundingBox(), await menu.boundingBox()];
    expect(Math.abs(t.x + t.width - (m.x + m.width))).toBeLessThanOrEqual(2);
    expect(m.y).toBeGreaterThanOrEqual(t.y + t.height);
    expect(m.x).toBeGreaterThanOrEqual(0);
    expect(m.y + m.height).toBeLessThanOrEqual(800);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });
}

// « Navigateur intégré » vit dans « ••• » : l'en-tête garde 6 actions au plus, le menu ouvre l'aperçu.
for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`navigateur intégré depuis « ••• » à ${width}px (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.addInitScript((theme) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:demo-theme", theme); }, theme);
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    const toolbar = page.locator(".terminal-toolbar");
    await expect(toolbar.getByRole("button", { name: "Navigateur intégré" })).toHaveCount(0);
    await (width < 760 ? toolbar.getByRole("button", { name: "Actions du fil" }) : toolbar.locator(".terminal-actions").getByRole("button", { name: "Actions de l’agent" })).click();
    const menu = page.getByRole("dialog", { name: "Actions du fil" });
    const item = menu.getByRole("button", { name: /Navigateur intégré/ });
    await expect(item).toBeVisible();
    expect(await auditUi(page, { scope: ".ny-tmenu", touchMin: width < 760 ? 40 : 36 })).toEqual([]);
    await item.click();
    await expect(menu).toBeHidden();
    // Docked by default: the shared drawer is named after its title; only the floating window says « Navigateur d'aperçu ».
    await expect(page.getByRole("dialog", { name: "Navigateur intégré" })).toBeVisible();
  });
}
