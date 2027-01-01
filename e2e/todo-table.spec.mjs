// SPDX-License-Identifier: AGPL-3.0-only
// Table view of the tasks: search, sort, selection and bulk actions, drag onto a status, inline editing, pages.
import { test, expect } from "@playwright/test";
import { seedDemo } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "parallel" });

const row = (page, text) => page.locator(".todo-table-row").filter({ has: page.getByRole("button", { name: text, exact: true }) });
const statusTab = (page, id) => page.locator(`.todo-table-tab[data-drop-status="${id}"]`);
const countOf = async (page, id) => Number(await statusTab(page, id).locator(".ny-roll-text").textContent());

async function openTable(page, { width = 1280, height = 800, theme = "noyau", folder = "All tasks", reducedMotion = "no-preference" } = {}) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion });
  await seedDemo(page, { theme, lang: "en", tourSeen: true });
  await page.goto("/?demo=heavy&view=todos");
  await page.getByRole("button", { name: "Classic", exact: true }).click();
  await page.locator(".todos-page").getByText(folder, { exact: true }).first().click();
  await expect(page.locator(".todo-table-row").first()).toBeVisible();
}

test("selected rows change status together, deletion asks in the bar first", async ({ page }) => {
  await openTable(page);
  const boxes = page.locator(".todo-table-row .nyp-check input");
  const doneBefore = await countOf(page, "done");
  await boxes.nth(0).click();
  await boxes.nth(2).click({ modifiers: ["Shift"] });
  const bar = page.getByRole("group", { name: "Actions on the selection" });
  await expect(bar.locator(".ny-roll-text")).toHaveText("3");
  await expect(page.getByRole("checkbox", { name: "Select every task on this page" })).toHaveJSProperty("indeterminate", true);
  await bar.getByRole("button", { name: /^Status/ }).click();
  await page.getByRole("option", { name: "Done" }).click();
  await expect(page.locator(".todo-table-notice")).toHaveText("3 tasks set to Done");
  await expect.poll(() => countOf(page, "done")).toBe(doneBefore + 3);

  const openBefore = await page.locator(".todo-table-tab").first().locator(".ny-roll-text").textContent();
  await page.getByRole("checkbox", { name: "Select every task on this page" }).check();
  await expect(bar.locator(".ny-roll-text")).toHaveText("25");
  await bar.getByRole("button", { name: `Select all ${openBefore}` }).click();
  await expect(bar.locator(".ny-roll-text")).toHaveText(openBefore);
  await bar.getByRole("button", { name: "Clear" }).click();
  await boxes.nth(0).click();
  await bar.getByRole("button", { name: "Delete" }).click();
  await expect(bar).toContainText("Delete 1 task?");
  await page.keyboard.press("Escape");
  await expect(page.locator(".todo-table-tab").first()).toHaveCount(0);
  await bar.getByRole("button", { name: "Delete" }).click();
  await expect(bar.getByRole("button", { name: "Delete" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".todo-table-notice")).toHaveText("1 task deleted");
  await expect(page.locator(".todo-table-tab").first().locator(".ny-roll-text")).toHaveText(String(Number(openBefore) - 1));
});

test("tasks are created and edited in place", async ({ page }) => {
  await openTable(page);
  await page.getByRole("button", { name: "New task", exact: true }).click();
  await page.keyboard.type("Draft the release note");
  await page.keyboard.press("Enter");
  await expect(row(page, "Draft the release note")).toBeVisible();
  // The line stays open for the next task.
  await expect(page.locator(".todo-table-draft-input")).toBeFocused();
  await expect(page.locator(".todo-table-draft-input")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(page.locator(".todo-table-draft")).toHaveCount(0);

  await row(page, "Draft the release note").locator(".todo-table-title").click();
  await page.keyboard.type(" dropped");
  await page.keyboard.press("Escape");
  await expect(row(page, "Draft the release note")).toBeVisible();
  await row(page, "Draft the release note").locator(".todo-table-title").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Publish the release note");
  await page.keyboard.press("Enter");
  const edited = row(page, "Publish the release note");
  await expect(edited).toBeVisible();

  await edited.getByRole("button", { name: /Change priority|Task priority/ }).click();
  await page.getByRole("option", { name: "High" }).click();
  await expect(edited.locator(".level-high")).toBeVisible();
  await edited.hover();
  await edited.locator(".todo-table-due").click();
  await edited.locator("input[type=date]").fill("2031-03-09");
  await page.keyboard.press("Enter");
  await expect(edited.locator(".todo-table-due")).toContainText("2031");
  // The row menu opens the same date field.
  await edited.locator(".todo-card-menu-trigger").click();
  await page.locator(".todo-card-menu-floating").getByRole("button", { name: /due date/i }).first().click();
});
