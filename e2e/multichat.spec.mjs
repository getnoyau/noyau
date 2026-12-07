// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

async function open(page, { width, theme = "noyau", query = "", height }) {
  await page.setViewportSize({ width, height: height || (width < 760 ? 844 : 860) });
  await seedDemo(page, { theme });
  // The demo seeds a filled grid; these tests start from an empty one, once, so reloads keep what they placed.
  await page.addInitScript(() => {
    if (sessionStorage.getItem("e2e:multichat-empty")) return;
    localStorage.setItem("demo:multichat", JSON.stringify({ layout: "2x2", slots: [] }));
    sessionStorage.setItem("e2e:multichat-empty", "1");
  });
  await page.goto(`/?demo=1&view=multichat${query}`);
  await page.locator(".multichat-agents").waitFor();
}

const agentButton = (page, index) => page.locator(".multichat-group button").nth(index);
const moduleButton = (page, name) => page.locator(".multichat-modules").getByRole("button", { name, exact: true });

// Synthetic HTML5 drag: Playwright's mouse drag does not carry custom dataTransfer types reliably.
async function drag(page, source, target) {
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await source.dispatchEvent("dragstart", { dataTransfer });
  await target.dispatchEvent("dragover", { dataTransfer });
  await expect(target).toHaveClass(/is-over/);
  await target.dispatchEvent("drop", { dataTransfer });
}

// Nothing wider than the window: neither the document nor the view, nor any box of the grid, scrolls sideways.
async function expectNoOverflow(page) {
  const widths = await page.evaluate(() => [document.documentElement, document.body, ...document.querySelectorAll("main.content, .multichat, .multichat-body, .multichat-agents, .multichat-grid")]
    .map((el) => ({ name: el.className || el.tagName, scroll: el.scrollWidth, client: el.clientWidth })));
  for (const box of widths) expect(box.scroll, `${box.name} overflows`).toBeLessThanOrEqual(box.client);
  // A focus or scrollIntoView on the last cell's far edge never shifts the view.
  await page.evaluate(() => [...document.querySelectorAll(".multichat-cell-actions button")].at(-1)?.scrollIntoView({ inline: "end" }));
  expect(await page.evaluate(() => [window.scrollX, document.querySelector("main.content").scrollLeft])).toEqual([0, 0]);
}

for (const theme of ["noyau", "light"]) {
  test(`desktop grid: place, drag, resize, persist, talk (1280px, ${theme})`, async ({ page }) => {
    await open(page, { width: 1280, theme });
    const grid = page.locator(".multichat-grid");
    await expect(grid.locator(".multichat-slot")).toHaveCount(4);
    // Agents are grouped by project, each group with its colour dot.
    await expect(page.locator(".multichat-group h3 i").first()).toBeVisible();

    await agentButton(page, 0).click();
    await agentButton(page, 1).click();
    await expect(grid.locator(".multichat-cell")).toHaveCount(2);
    await drag(page, page.locator(".multichat-group li").nth(2), grid.locator(".multichat-slot").last());
    await expect(grid.locator(".multichat-cell")).toHaveCount(3);
    await expect(grid.locator(".multichat-cell .agent-conversation.is-cell")).toHaveCount(3);
    // Cells never carry the side panel.
    await expect(grid.locator(".agent-workbench")).toHaveCount(0);
    await page.screenshot({ path: shotPath(`multichat-2x2-1280-${theme}.png`) });
    expect(await auditUi(page, { scope: ".multichat" })).toEqual([]);

    await page.getByRole("button", { name: "3×3" }).click();
    await expect(grid.locator(".multichat-slot")).toHaveCount(6);
    await page.getByRole("button", { name: "1×2" }).click();
    await expect(grid.locator(".multichat-cell")).toHaveCount(2);

    // Remembered across reloads.
    await page.reload();
    await expect(page.getByRole("button", { name: "1×2" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".multichat-grid .multichat-cell")).toHaveCount(2);

    // A message sent from a cell reaches that agent.
    const first = page.locator(".multichat-cell").first();
    await first.getByLabel("Message à l’agent").fill("Point rapide ?");
    await first.getByLabel("Message à l’agent").press("Enter");
    await expect(first.getByText("Point rapide ?")).toBeVisible();
    await expect(first.getByText("Bien reçu.", { exact: false })).toBeVisible({ timeout: 8000 });

    // Enlarge one cell, then back to the grid.
    await first.getByRole("button", { name: "Agrandir" }).click();
    await expect(page.locator(".multichat-grid .multichat-cell")).toHaveCount(1);
    expect(await auditUi(page, { scope: ".multichat" })).toEqual([]);
    await page.getByRole("button", { name: "Revenir à la grille" }).click();
    await expect(page.locator(".multichat-grid .multichat-cell")).toHaveCount(2);

    await page.getByRole("button", { name: "Vider la grille" }).click();
    await expect(page.locator(".multichat-grid .multichat-cell")).toHaveCount(0);
  });

  test(`modules in slots: list, drag, "+" picker, pickers, persist (1280px, ${theme})`, async ({ page }) => {
    await open(page, { width: 1280, theme });
    const grid = page.locator(".multichat-grid");
    await agentButton(page, 0).click();
    // A note: the note list first, then the note itself.
    await moduleButton(page, "Notes").click();
    const notes = grid.locator(".multichat-cell.is-notes");
    await notes.locator(".nyn-item").first().click();
    await expect(notes.locator(".nyn-editor")).toBeVisible();
    await expect(notes.locator(".nyn-list")).toHaveCount(0);
    // The calendar, dragged from the module list.
    await drag(page, page.locator(".multichat-modules li").filter({ hasText: "Calendrier" }), grid.locator(".multichat-slot").first());
    await expect(grid.locator(".multichat-cell.is-calendar .todo-calendar-grid")).toBeVisible();
    await expect(moduleButton(page, "Calendrier")).toHaveAttribute("aria-pressed", "true");
    // The board, through the "+" of the last empty slot.
    await page.getByRole("button", { name: "2×3" }).click();
    await grid.locator(".multichat-slot-add").first().click();
    const picker = grid.getByRole("dialog", { name: "Ajouter dans cette case" });
    await expect(picker).toBeVisible();
    await page.screenshot({ path: shotPath(`multichat-picker-1280-${theme}.png`) });
    expect(await auditUi(page, { scope: ".multichat-picker" })).toEqual([]);
    await picker.getByRole("button", { name: "Tâches" }).click();
    await expect(grid.locator(".multichat-cell.is-board")).toBeVisible();
    // Files ask for a project first.
    await grid.locator(".multichat-slot-add").first().click();
    await picker.getByRole("button", { name: "Fichiers" }).click();
    const files = grid.locator(".multichat-cell.is-files");
    await expect(files.getByText("Les fichiers de quel projet ?")).toBeVisible();
    await files.locator(".multichat-choice button").first().click();
    await expect(files.locator(".multichat-project-tag")).toBeVisible();
    await expect(files.getByRole("button", { name: "Changer" })).toBeVisible();
    // The agent search of the picker narrows the list.
    await grid.locator(".multichat-slot-add").first().click();
    await picker.getByLabel("Chercher un agent").fill("Newsletter");
    await expect(picker.locator(".multichat-picker-agents button")).toHaveCount(1);
    await picker.getByRole("button", { name: "Fermer" }).click();
    await expect(grid.locator(".multichat-cell")).toHaveCount(5);
    await page.screenshot({ path: shotPath(`multichat-modules-1280-${theme}.png`) });
    expect(await auditUi(page, { scope: ".multichat", ignore: [".multichat-module"] })).toEqual([]);
    await expectNoOverflow(page);

    // Slots and the note they show are remembered.
    await page.reload();
    await expect(page.locator(".multichat-grid .multichat-cell")).toHaveCount(5);
    await expect(page.locator(".multichat-cell.is-notes .nyn-editor")).toBeVisible();
  });
}

test("no horizontal overflow from 1280 to 3840 px, sidebar open or folded; agent, note and calendar side by side", async ({ page }) => {
  await open(page, { width: 2560, height: 1300 });
  await page.getByRole("button", { name: "1×3" }).click();
  // A long agent name stays inside the list.
  await agentButton(page, 0).click();
  await moduleButton(page, "Notes").click();
  await page.locator(".multichat-cell.is-notes .nyn-item").first().click();
  await moduleButton(page, "Calendrier").click();
  await expect(page.locator(".multichat-cell.is-calendar .todo-calendar-grid")).toBeVisible();
  await expect(page.locator(".multichat-cell.is-notes .nyn-editor")).toBeVisible();
  await page.screenshot({ path: shotPath("multichat-modules-2560.png") });
  for (const width of [1280, 1920, 2560, 3840]) {
    for (const folded of [false, true]) {
      await page.setViewportSize({ width, height: 1100 });
      const isFolded = await page.locator(".app-shell.sidebar-folded").count();
      if (Boolean(isFolded) !== folded) await page.locator(folded ? ".ny-sidebar-fold" : ".ny-sidebar-reopen").click();
      await expect(page.locator(".multichat-grid .multichat-cell")).toHaveCount(3);
      await expectNoOverflow(page);
      // The calendar's "Today" pill stays whole and inside its cell, even in a narrow slot.
      const today = page.locator(".multichat-cell.is-calendar .cal-today-btn");
      expect(await today.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= el.closest(".multichat-cell").getBoundingClientRect().right)).toBe(true);
      const name = page.locator(".multichat-group button").filter({ hasText: "Idée d'extension" }).locator(".multichat-agent-name");
      expect(await name.evaluate((el) => el.getBoundingClientRect().right <= el.closest(".multichat-agents").getBoundingClientRect().right)).toBe(true);
    }
  }
});

test("plain profiles get no terminal", async ({ page }) => {
  await open(page, { width: 1280, query: "&persona=builder" });
  await expect(moduleButton(page, "Notes")).toBeVisible();
  await expect(moduleButton(page, "Terminal")).toHaveCount(0);
});

test("developers get a terminal, picked among the open ones", async ({ page }) => {
  await open(page, { width: 1280 });
  await moduleButton(page, "Terminal").click();
  const terminal = page.locator(".multichat-cell.is-terminal");
  await expect(terminal.getByText("Quel terminal ?")).toBeVisible();
  await terminal.locator(".multichat-choice button").first().click();
  await expect(terminal.locator(".multichat-project-tag")).toHaveText("Terminal");
  await page.screenshot({ path: shotPath("multichat-terminal-1280.png") });
});

for (const theme of ["noyau", "light"]) {
  test(`phone: one slot at a time with a switcher (390px, ${theme})`, async ({ page }) => {
    await open(page, { width: 390, theme });
    await expect(page.locator(".multichat-empty")).toBeVisible();
    await agentButton(page, 0).click();
    await agentButton(page, 1).click();
    await moduleButton(page, "Calendrier").click();
    const tabs = page.getByRole("tablist", { name: "Affichés dans la grille" }).getByRole("tab");
    await expect(tabs).toHaveCount(3);
    // The slot just added is the one shown, alone.
    await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".multichat-single .multichat-cell")).toHaveCount(1);
    await expect(page.locator(".multichat-single .multichat-cell.is-calendar")).toBeVisible();
    await tabs.nth(0).click();
    await expect(page.locator(".multichat-single .multichat-cell .agent-conversation.is-cell")).toBeVisible();
    await expect(page.locator(".multichat-single .ny-loading:not(.is-done)")).toHaveCount(0);
    await page.screenshot({ path: shotPath(`multichat-390-${theme}.png`) });
    expect(await auditUi(page, { scope: ".multichat" })).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}
