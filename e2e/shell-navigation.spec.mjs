// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedDemo, seedStorage } from "./helpers/storage.mjs";
import { mockApi } from "./helpers/shell-fixtures.mjs";

// Desktop navigation: sidebar, page header, useful Ctrl+K palette at rest, Settings in sections.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedStorage(page);
  await mockApi(page);
});

test("the sidebar leads to the views and marks the current page", async ({ page }) => {
  await page.goto("/");
  const views = page.getByRole("navigation", { name: "Vues" });
  const current = views.locator(".nycl-view[aria-current]");
  await expect(current).toHaveAccessibleName("Accueil");
  for (const label of ["Projets", "Tâches"]) {
    await views.getByRole("button", { name: label }).click();
    await expect(current).toHaveAccessibleName(label);
    await expect(page.locator(".ny-page-head h1")).toHaveText(label);
  }
  await views.getByRole("button", { name: "Plus" }).click();
  await page.getByRole("menu", { name: "Plus" }).getByRole("menuitem", { name: "Missions" }).click();
  await expect(views.getByRole("button", { name: "Plus: Missions" })).toBeVisible();
  await page.locator(".ny-foot-settings:not(.ny-foot-admin)").click();
  await expect(page.locator(".settings-page")).toBeVisible();
  await expect(page.locator(".ny-foot-settings:not(.ny-foot-admin)")).toHaveAttribute("aria-current", "page");
});

test("a person chooses the views of the sidebar, and the agents keep their place", async ({ page }) => {
  await page.goto("/");
  const views = page.getByRole("navigation", { name: "Vues" });
  const favorites = () => views.locator("[data-nav-id]").evaluateAll((nodes) => nodes.map((node) => node.dataset.navId));
  const agentsTop = () => page.locator(".nycl-list").evaluate((node) => node.getBoundingClientRect().top);
  await expect.poll(favorites).toEqual(["dashboard", "projects", "todos"]);
  const before = await agentsTop();
  await views.getByRole("button", { name: "Plus" }).click();
  await page.getByRole("menuitem", { name: "Modifier" }).click();
  const edit = page.getByRole("dialog", { name: "Réorganiser le menu" });
  expect(await agentsTop()).toBe(before);
  await edit.getByRole("button", { name: "Garder « Missions » dans la barre latérale" }).click();
  await edit.getByRole("button", { name: "Garder « Accueil » dans la barre latérale" }).click();
  await edit.getByRole("button", { name: "Déplacer « Missions »" }).press("ArrowUp");
  // In a grid the favourites are moved in the sidebar itself, in two directions, without opening them.
  await edit.getByRole("radio", { name: "Colonnes" }).click();
  const box = async (name) => views.getByRole("button", { name }).boundingBox();
  const [first, last] = [await box("Projets"), await box("Tâches")];
  expect(last.y).toBeGreaterThan(first.y);
  await page.mouse.move(first.x + 10, first.y + 10);
  await page.mouse.down();
  await page.mouse.move(last.x + 10, last.y + 10, { steps: 5 });
  await page.mouse.up();
  await expect.poll(favorites).toEqual(["missions", "todos", "projects"]);
  await page.keyboard.press("ArrowUp");
  await expect.poll(favorites).toEqual(["projects", "missions", "todos"]);
  await expect(views.getByRole("button", { name: "Plus: Accueil" })).toBeVisible();
  await edit.getByRole("radio", { name: "Icônes" }).click();
  await page.keyboard.press("Escape");
  await expect(edit).toBeHidden();
  await page.reload();
  await expect.poll(favorites).toEqual(["projects", "missions", "todos"]);
  await expect(views.getByRole("button", { name: "Projets" })).toHaveAttribute("data-tip", "Projets");
  expect((await views.boundingBox()).height).toBeLessThanOrEqual(40);
});

test("the Ctrl+K palette offers actions at rest and opens a view", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".content")).toBeVisible();
  const palette = page.getByRole("dialog", { name: "Palette de commandes" });
  // The shortcut subscribes after the first render: retry until it opens.
  await expect(async () => { await page.keyboard.press("Control+k"); await expect(palette).toBeVisible({ timeout: 500 }); }).toPass();
  await expect(palette.getByRole("heading", { name: "Aller à" })).toBeVisible();
  expect(await palette.getByRole("option").count()).toBeGreaterThan(3);
  await palette.getByRole("textbox", { name: "Rechercher" }).fill("Projets");
  await palette.getByRole("option", { name: /Projets/ }).first().click();
  await expect(palette).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Vues" }).locator("[aria-current]")).toHaveAccessibleName("Projets");
});


test.describe("the side panel of a conversation replaces the header buttons", () => {
  const openThread = async (page) => {
    await seedDemo(page, { theme: "noyau", lang: "fr", tourSeen: true });
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    await expect(page.locator(".ny-sub-prs")).toBeVisible();
  };

  test("a non-technical profile still reaches the changes and the terminal", async ({ page }) => {
    await openThread(page);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:persona", { detail: "builder" })));
    const more = page.locator(".ny-tmenu-trigger");
    await more.click();
    // The tiles meant for the phone stay there.
    await expect(page.locator(".ny-tmenu-tile").filter({ visible: true })).toHaveText(["Fichiers", /^4?Changements$/]);
    await page.getByRole("button", { name: "Changements de l'agent" }).click();
    await expect(page.getByRole("dialog").filter({ has: page.getByRole("tab") })).toBeVisible();
    await page.keyboard.press("Escape");
    const terminal = page.getByRole("button", { name: "Afficher le terminal" }).filter({ visible: true });
    for (const isShown of [true, false]) {
      await terminal.click();
      await expect(terminal).toHaveAttribute("aria-pressed", String(isShown));
      await expect(page.locator(".terminal-page.conversation-mode")).toHaveCount(isShown ? 0 : 1);
    }
  });

  test("the guided tour finds the terminal and the files with the panel open or closed", async ({ page }) => {
    await openThread(page);
    const anchor = (name) => page.locator(`[data-tour="${name}"]`).filter({ visible: true });
    for (const isOpen of [true, false]) {
      if (!isOpen) await page.getByRole("button", { name: "Masquer le panneau latéral" }).click();
      for (const name of ["view-toggle", "files", "projects"]) await expect(anchor(name), `${name}, panel ${isOpen ? "open" : "closed"}`).toHaveCount(1);
    }
  });
});
