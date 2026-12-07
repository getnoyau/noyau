// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Task kanban from tablet to desktop: readable columns, "Terminé" open, collapsible sidebar.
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
  await seedDemo(page, { theme, lang });
  await page.goto("/?demo=1&view=todos");
  await page.getByRole("button", { name: /^(All tasks|Toutes les tâches)/ }).first().click();
  await page.locator(".todo-board-card").first().waitFor();
  await waitForAnimations(page);
  return { context, page };
};

// Exception: the *N reference keeps a 22 px glyph, its hit area is 40 px (::before, design/todo-board.css).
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
    // Wide enough for a card title to fit a few words per line, not two.
    expect(board.text).toBeGreaterThanOrEqual(150);
    if (item.width >= 760) {
      for (const width of board.widths) expect(width).toBeGreaterThanOrEqual(280);
      // The four built-in columns (To do, In progress, To review, Done) scroll sideways next to the sidebar.
      expect(board.overflow).toBe(true);
    }
    expect(await auditUi(page, { scope: ".todos-page", touchMin: item.width < 760 ? 40 : 24, ignore: IGNORE })).toEqual([]);
    await context.close();
  });
}

test("sidebar collapsed at 1032 px: the board takes the width, the reopen button brings it back", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[1]);
  const before = await page.locator(".todo-board").evaluate((el) => el.clientWidth);
  await page.getByRole("button", { name: "Replier la barre latérale" }).click();
  await expect(page.locator(".app-shell")).toHaveClass(/sidebar-folded/);
  await expect(page.locator(".ny-sidebar")).toBeHidden();
  await expect.poll(() => page.locator(".todo-board").evaluate((el) => el.clientWidth)).toBeGreaterThan(before + 200);
  expect(await auditUi(page, { scope: ".todos-page", touchMin: 24 })).toEqual([]);

  // A fixed top-left button unfolds it again, on every page (0d664ec0).
  const reopen = page.getByRole("button", { name: "Afficher la barre latérale" });
  await reopen.click();
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-folded/);
  await expect(page.locator(".ny-sidebar")).toBeVisible();
  await expect(reopen).toHaveCount(0);

  // The collapse does not survive a reload: the sidebar never disappears by itself.
  await page.getByRole("button", { name: "Replier la barre latérale" }).click();
  await expect(page.locator(".app-shell")).toHaveClass(/sidebar-folded/);
  await page.reload();
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-folded/);
  await expect(page.locator(".ny-sidebar")).toBeVisible();
  await context.close();
});

test("in a conversation, the sidebar opens unfolded even if collapsed elsewhere", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[1]);
  await page.getByRole("button", { name: "Replier la barre latérale" }).click();
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-folded/);
  await expect(page.locator(".ny-sidebar")).toBeVisible();
  // Conversations can fold the sidebar too since 7caa1a6e.
  await expect(page.locator(".ny-sidebar-fold")).toBeVisible();
  // Going back to tasks finds the sidebar open.
  await page.goto("/?demo=1&view=todos");
  await expect(page.locator(".ny-sidebar")).toBeVisible();
  await context.close();
});
