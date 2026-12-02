// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Kanban des tâches de la tablette au bureau : colonnes lisibles, « Terminé » ouvert, barre latérale repliable.
test.use({ serviceWorkers: "block" });
const CASES = [
  { width: 768, height: 1024, theme: "noyau", lang: "fr" },
  { width: 1032, height: 1376, theme: "noyau", lang: "fr" },
  { width: 1032, height: 1376, theme: "light", lang: "en" },
  { width: 1180, height: 820, theme: "light", lang: "fr" },
  { width: 1280, height: 900, theme: "noyau", lang: "en" },
  { width: 390, height: 844, theme: "noyau", lang: "fr" },
  { width: 390, height: 844, theme: "light", lang: "en" },
];

const open = async (browser, { width, height, theme, lang }) => {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: width < 1200, locale: lang === "en" ? "en-US" : "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(({ theme, lang }) => {
    localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
  }, { theme, lang });
  await page.goto("/?demo=1&view=todos");
  await page.getByRole("button", { name: /^(All tasks|Toutes les tâches)/ }).first().click();
  await page.locator(".todo-board-card").first().waitFor();
  await page.waitForTimeout(300);
  return { context, page };
};

// Exception : le renvoi *N garde un dessin de 22 px, sa zone sensible fait 40 px (::before, design/todo-board.css).
const IGNORE = [".todo-ref-pill"];

for (const item of CASES) {
  test(`kanban ${item.width} px, ${item.theme}, ${item.lang}`, async ({ browser }) => {
    const { context, page } = await open(browser, item);
    const board = await page.evaluate(() => {
      const el = document.querySelector(".todo-board");
      const columns = [...el.querySelectorAll(":scope > .todo-board-column")];
      return {
        overflow: el.scrollWidth > el.clientWidth + 1,
        collapsed: columns.filter((column) => column.classList.contains("collapsed")).length,
        widths: columns.map((column) => column.getBoundingClientRect().width).filter(Boolean),
        text: Math.min(...[...el.querySelectorAll(".todo-card-text")].map((node) => node.getBoundingClientRect().width).filter(Boolean)),
      };
    });
    expect(board.collapsed).toBe(0);
    // Assez large pour qu'un titre de carte tienne en quelques mots par ligne, pas deux.
    expect(board.text).toBeGreaterThanOrEqual(150);
    if (item.width >= 760) {
      for (const width of board.widths) expect(width).toBeGreaterThanOrEqual(280);
      expect(board.overflow).toBe(item.width < 1280);
    }
    expect(await auditUi(page, { scope: ".todos-page", touchMin: item.width < 760 ? 40 : 24, ignore: IGNORE })).toEqual([]);
    await context.close();
  });
}

test("barre latérale repliée à 1032 px : le tableau prend la largeur, Menu la rouvre", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[1]);
  const before = await page.locator(".todo-board").evaluate((el) => el.clientWidth);
  await page.getByRole("button", { name: "Replier la barre latérale" }).click();
  await expect(page.locator(".app-shell")).toHaveClass(/sidebar-folded/);
  await expect(page.locator(".ny-sidebar")).toBeHidden();
  await expect.poll(() => page.locator(".todo-board").evaluate((el) => el.clientWidth)).toBeGreaterThan(before + 200);
  expect(await auditUi(page, { scope: ".todos-page", touchMin: 24 })).toEqual([]);

  await page.locator(".ny-topbar .menu-button").click();
  await expect(page.locator(".ny-sidebar")).toBeVisible();
  await page.locator(".menu-backdrop").click({ position: { x: 900, y: 600 } });
  await expect(page.locator(".ny-sidebar")).toBeHidden();

  // Le repli ne survit pas au rechargement : la barre ne disparaît jamais d'elle-même.
  await page.reload();
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-folded/);
  await page.getByRole("button", { name: "Replier la barre latérale" }).click();
  await page.locator(".ny-topbar .menu-button").click();
  await page.getByRole("button", { name: "Garder la barre latérale ouverte" }).click();
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-folded/);
  await expect(page.locator(".ny-sidebar")).toBeVisible();
  await context.close();
});

test("dans une conversation, la barre latérale reste visible même repliée ailleurs", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[1]);
  await page.getByRole("button", { name: "Replier la barre latérale" }).click();
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-folded/);
  await expect(page.locator(".ny-sidebar")).toBeVisible();
  await expect(page.locator(".ny-sidebar-fold")).toHaveCount(0);
  // Revenir aux tâches retrouve la barre ouverte.
  await page.goto("/?demo=1&view=todos");
  await expect(page.locator(".ny-sidebar")).toBeVisible();
  await context.close();
});
