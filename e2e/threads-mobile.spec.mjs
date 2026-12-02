// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Écran « Fils » au téléphone : épinglés, récents, tri mémorisé, épingler par appui long. THREADS_CAPTURE=<dossier> enregistre les captures.
const dir = process.env.THREADS_CAPTURE;
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function openThreads(page, theme = "noyau") {
  await page.addInitScript((value) => {
    localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
  }, theme);
  await page.goto("/?demo=1");
  await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
  await expect(page.locator(".ny-m-threads")).toBeVisible();
}

async function longPress(row) {
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  const point = { pointerType: "touch", isPrimary: true, clientX: box.x + 60, clientY: box.y + box.height / 2 };
  await row.dispatchEvent("pointerdown", point);
  await row.page().waitForTimeout(650);
  await row.dispatchEvent("pointerup", point);
  await row.dispatchEvent("click", point);
}

const sectionIds = (page) => page.locator(".ny-m-threads [data-thread-section]").evaluateAll((nodes) => nodes.map((node) => node.dataset.threadSection));

test("épinglés et récents en tête, tri mémorisé, appui long pour épingler", async ({ page }) => {
  await openThreads(page);
  const ids = await sectionIds(page);
  expect(ids.slice(0, 2)).toEqual(["pinned", "recent"]);
  expect(ids.length).toBeGreaterThan(3);
  const recent = page.locator('[data-thread-section="recent"] [data-thread-id]');
  expect(await recent.count()).toBeLessThanOrEqual(5);
  await expect(page.locator('[data-thread-section="recent"] [data-pinned]')).toHaveCount(0);

  // Appui long : le menu du fil s'ouvre sans ouvrir le fil ; « Épingler » le remonte dans « Épinglés ».
  const row = page.locator('[data-thread-section="atlas"] [data-thread-id="demo-atlas-a11y"]');
  await longPress(row);
  const menu = page.locator(".ny-thread-menu");
  await expect(menu).toBeVisible();
  await expect(page.locator(".ny-m-threads")).toBeVisible();
  await menu.getByRole("menuitem", { name: /^Épingler/ }).click();
  await expect(page.locator('[data-thread-section="pinned"] [data-thread-id="demo-atlas-a11y"]')).toHaveCount(1);

  // Tri « Par nom » : une liste A-Z sous les épinglés et les récents, gardée après rechargement.
  await page.getByRole("button", { name: "Trier les agents" }).click();
  await page.getByRole("option", { name: "Par nom" }).click();
  expect(await sectionIds(page)).toEqual(["pinned", "recent", "all"]);
  const names = await page.locator('[data-thread-section="all"] .ny-m-thread-text strong').allTextContents();
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" })));
  await page.reload();
  await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
  await expect(page.getByRole("button", { name: "Trier les agents" })).toHaveText("Par nom");

  await page.getByRole("button", { name: "Trier les agents" }).click();
  await page.getByRole("option", { name: "Par état" }).click();
  expect((await sectionIds(page)).filter((id) => id.startsWith("state-"))[0]).toBe("state-attention");
  await page.getByRole("button", { name: "Trier les agents" }).click();
  await page.getByRole("option", { name: "Récents d'abord" }).click();
  expect(await sectionIds(page)).toEqual(["pinned", "all"]);
});

test.describe("captures", () => {
  test.skip(!dir, "captures seulement sur demande");
  for (const theme of ["noyau", "light", "moving-castle"]) test(`fils téléphone ${theme}`, async ({ page }) => {
    const shot = (name) => page.screenshot({ path: `${dir}/fils-tri-telephone-${theme}-${name}.png` });
    await openThreads(page, theme);
    await page.waitForTimeout(300);
    await shot("projet");
    await page.getByRole("button", { name: "Trier les agents" }).click();
    await page.waitForTimeout(200);
    await shot("menu-tri");
    await page.getByRole("option", { name: "Par état" }).click();
    await page.waitForTimeout(200);
    await shot("etat");
    await longPress(page.locator('[data-thread-section="state-available"] [data-thread-id]').first());
    await page.waitForTimeout(250);
    await shot("appui-long");
  });
});
