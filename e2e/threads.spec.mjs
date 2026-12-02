// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Organisation des fils en mode démonstration ; THREADS_CAPTURE=<dossier> enregistre aussi les captures.
const dir = process.env.THREADS_CAPTURE;
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function openDemo(page, { theme = "noyau", width = 1440, height = 900 } = {}) {
  await page.setViewportSize({ width, height });
  await page.addInitScript((value) => { localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo", "1"); }, theme);
  await page.goto("/");
  await expect(page.locator(".content")).toBeVisible();
  if (width >= 800) await expect(page.locator(".ny-sidebar")).toBeVisible();
}

test("lanes, menu, settle with undo, snooze presets", async ({ page }) => {
  await openDemo(page);
  const sidebar = page.locator(".ny-sidebar");
  await expect(sidebar.locator('[data-thread-lane="pinned"] [data-thread-id]')).toHaveCount(2);
  await expect(sidebar.locator('[data-thread-lane="snoozed"] [data-thread-id="demo-lumen-newsletter"]')).toHaveCount(1);
  await expect(sidebar.locator('[data-thread-lane="settled"]')).toBeAttached();

  const row = sidebar.locator('[data-thread-lane="active"] [data-thread-id="demo-atlas-a11y"]');
  await row.click({ button: "right" });
  const menu = page.locator(".ny-thread-menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: /Mettre en pause/ }).click();
  await expect(menu.getByRole("menuitem", { name: /^demain 9:00/ })).toBeVisible();
  if (dir) await page.screenshot({ path: `${dir}/fils-menu-pause.png` });
  await menu.getByRole("menuitem", { name: /^Régler/ }).click();

  const toast = page.locator(".ny-undo-toast");
  await expect(toast).toContainText("Fil réglé");
  await expect(sidebar.locator('[data-thread-lane="settled"] [data-thread-id="demo-atlas-a11y"]')).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect(sidebar.locator('[data-thread-lane="active"] [data-thread-id="demo-atlas-a11y"]')).toHaveCount(1);

  await page.keyboard.press("Control+Alt+n");
  await expect(page.locator("#project")).toHaveValue("__scratch__");
  await expect(page.locator("#first-prompt")).toBeVisible();
});

test.describe("captures", () => {
  test.skip(!dir, "captures seulement sur demande");
  for (const [label, width, height] of [["bureau", 1440, 900], ["telephone", 390, 844]]) {
    for (const theme of ["noyau", "moving-castle"]) test(`fils ${label} ${theme}`, async ({ page }) => {
      const phone = width < 800;
      await openDemo(page, { theme, width, height });
      const shot = (name) => page.screenshot({ path: `${dir}/fils-${label}-${theme}-${name}.png` });
      // Téléphone : la liste est l'écran « Fils » du dock ; appui long = menu contextuel.
      const list = phone ? page.locator(".ny-m-threads") : page.locator(".ny-sidebar");
      if (phone) { await page.locator('.workspace-dock button[aria-label^="Agents"]').click(); await page.waitForTimeout(400); }
      else { await list.locator('[data-thread-lane="settled"] > summary').click(); await page.waitForTimeout(300); }
      await shot("barre");
      await list.locator('[data-thread-id="demo-helix-ingest"]').last().click({ button: "right" });
      await page.locator(".ny-thread-menu").getByRole("menuitem", { name: /Mettre en pause/ }).click();
      await page.waitForTimeout(250);
      await shot("menu");
      await page.locator(".ny-thread-menu").getByRole("menuitem", { name: /^Régler/ }).click();
      await page.waitForTimeout(250);
      await shot("annuler");
      await page.keyboard.press("Control+Alt+n");
      await page.waitForTimeout(400);
      await shot("nouveau");
      await page.keyboard.press("Escape");
      await page.goto("/?view=settings&section=fils");
      await page.waitForTimeout(600);
      await page.locator("#reglages-fils").scrollIntoViewIfNeeded();
      await shot("reglages");
    });
  }
});

test("an opened agent that keeps working stays in Récents, without a duplicate under Au travail", async ({ page }) => {
  await openDemo(page);
  const sidebar = page.locator(".ny-sidebar");
  await sidebar.locator('[data-thread-id="demo-orbit-billing"]').first().click();
  await expect(sidebar.locator('[data-thread-lane="recent"] [data-thread-id="demo-orbit-billing"]')).toHaveCount(1);
  await expect(sidebar.locator('[data-thread-lane="working"] [data-thread-id="demo-orbit-billing"]')).toHaveCount(0);
});
