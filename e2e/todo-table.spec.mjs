// SPDX-License-Identifier: AGPL-3.0-only
// Table view of the tasks: search, sort, selection and bulk actions, drag onto a status, inline editing, pages.
import { test, expect } from "@playwright/test";
import { seedDemo } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "parallel" });

const row = (page, text) => page.locator(".todo-table-row").filter({ has: page.getByRole("button", { name: text, exact: true }) });
const statusTab = (page, id) => page.locator(`.todo-table-tab[data-drop-status="${id}"]`);
const countOf = async (page, id) => Number(await statusTab(page, id).locator(".ny-roll-text").textContent());
const titles = (page) => page.locator(".todo-table-title").allTextContents();
const header = (page, name) => page.getByRole("columnheader", { name, exact: true });

async function openTable(page, { width = 1280, height = 800, theme = "noyau", folder = "All tasks", reducedMotion = "no-preference" } = {}) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion });
  await seedDemo(page, { theme, lang: "en", tourSeen: true });
  await page.goto("/?demo=heavy&view=todos");
  await page.getByRole("button", { name: "Classic", exact: true }).click();
  await page.locator(".todos-page").getByText(folder, { exact: true }).first().click();
  await expect(page.locator(".todo-table-row").first()).toBeVisible();
}

async function carryTo(page, source, target) {
  await source.hover();
  const grip = await source.locator(".todo-table-grip").boundingBox();
  const box = await target.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
}

test("search narrows the rows and a header click sorts them both ways", async ({ page }) => {
  await openTable(page);
  const search = page.getByRole("searchbox", { name: "Search tasks" });
  await search.fill("apple pay");
  await expect(page.locator(".todo-table-row")).toHaveCount(1);
  await search.fill("nothing like this");
  await expect(page.getByText("No task matches")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.locator(".todo-table-row")).toHaveCount(25);

  await expect(header(page, "Updated")).toHaveAttribute("aria-sort", "descending");
  await header(page, "Task").getByRole("button").click();
  await expect(header(page, "Task")).toHaveAttribute("aria-sort", "ascending");
  await expect(header(page, "Updated")).toHaveAttribute("aria-sort", "none");
  const first = (await titles(page))[0];
  await header(page, "Task").getByRole("button").click();
  await expect(header(page, "Task")).toHaveAttribute("aria-sort", "descending");
  expect((await titles(page))[0]).not.toBe(first);
  await header(page, "Priority").getByRole("button").click();
  await expect(page.locator(".todo-table-row").first().locator(".level-high")).toBeVisible();
});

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

test("a row is carried to a status tab with the pointer", async ({ page }) => {
  await openTable(page);
  const before = { doing: await countOf(page, "doing"), done: await countOf(page, "done") };
  const source = row(page, "Move annual plans to Stripe");
  await carryTo(page, source, statusTab(page, "done"));
  await expect(page.locator(".todo-table-ghost")).toBeVisible();
  await expect(source).toHaveClass(/is-carried/);
  await expect(statusTab(page, "done")).toHaveAttribute("data-drop-over", "");
  await page.mouse.up();
  await expect(page.locator(".todo-table-ghost")).toHaveCount(0);
  await expect.poll(() => countOf(page, "done")).toBe(before.done + 1);
  expect(await countOf(page, "doing")).toBe(before.doing - 1);
  await statusTab(page, "done").click();
  await expect(row(page, "Move annual plans to Stripe")).toBeVisible();

  // Escape in flight: the row goes back and nothing changes.
  await carryTo(page, row(page, "Move annual plans to Stripe"), statusTab(page, "todo"));
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".todo-table-ghost")).toHaveCount(0);
  expect(await countOf(page, "done")).toBe(before.done + 1);
});

test("a row is carried with the keyboard and each step is announced", async ({ page }) => {
  await openTable(page);
  const before = await countOf(page, "todo");
  const spoken = page.locator(".todo-table-spoken");
  const grip = row(page, "Pay in three instalments").locator(".todo-table-grip");
  await grip.focus();
  await page.keyboard.press("Space");
  await expect(spoken).toContainText("1 task picked up");
  await page.keyboard.press("ArrowRight");
  await expect(statusTab(page, "todo")).toHaveAttribute("data-drop-over", "");
  await expect(spoken).toHaveText("Drop on To do");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-drop-over]")).toHaveCount(0);
  expect(await countOf(page, "todo")).toBe(before);

  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect.poll(() => countOf(page, "todo")).toBe(before + 1);
  await expect(row(page, "Pay in three instalments").locator(".todo-table-status")).toContainText("To do");
});

test("a row dropped on a subfolder tab moves into it", async ({ page }) => {
  await openTable(page, { folder: "Atlas Réservations Internationales Entreprise" });
  const target = page.locator(".todo-subfolder-bar [data-drop-folder]").filter({ hasText: "Application mobile" });
  const before = await target.textContent();
  const source = row(page, "Check the Apple Pay flow on iPhone");
  await carryTo(page, source, target);
  await page.mouse.up();
  await expect(target).not.toHaveText(before);
  await expect(source.locator(".todo-table-folder")).toContainText("Application mobile");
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

test("pages keep 25 rows and the header stays in view", async ({ page }) => {
  await openTable(page);
  const firstPage = await titles(page);
  expect(firstPage).toHaveLength(25);
  await expect(page.locator(".todo-table-foot")).toContainText("Showing 1–25 of");
  await page.locator(".todo-table-foot").scrollIntoViewIfNeeded();
  const topbar = await page.locator(".content > .topbar").boundingBox();
  const head = await page.locator(".todo-table-head").boundingBox();
  const bar = await page.locator(".todo-table-bar").boundingBox();
  expect(Math.abs(bar.y - (topbar.y + topbar.height))).toBeLessThanOrEqual(1);
  expect(Math.abs(head.y - (bar.y + bar.height))).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Page 2" }).click();
  await expect(page.locator(".todo-table-foot")).toContainText("Showing 26–");
  expect(await titles(page)).not.toEqual(firstPage);
});

test("a row that comes back is the one under the pointer while its neighbours slide away", async ({ page }) => {
  await openTable(page);
  const rows = page.locator(".todo-table-swipe");
  const lastId = await rows.last().getAttribute("data-row-id");
  const search = page.getByRole("searchbox", { name: "Search tasks" });
  await search.fill(await rows.last().locator(".todo-table-title").textContent());
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute("data-row-id", lastId);
  // Motion frozen on its first frame: the kept row is still drawn where the first row now is.
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function frozen(...args) { const motion = animate.apply(this, args); motion.pause(); return motion; };
  });
  await search.fill("");
  await expect(rows).toHaveCount(25);
  const [expected, touched, sliding] = await page.evaluate((keptId) => {
    const first = document.querySelector(".todo-table-swipe");
    const box = first.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    const kept = document.querySelector(`.todo-table-swipe[data-row-id="${keptId}"]`).getBoundingClientRect();
    return [first.dataset.rowId, hit.closest("[data-row-id]")?.dataset.rowId, Math.abs(kept.y - box.y) < 1];
  }, lastId);
  expect(sliding).toBe(true);
  expect(touched).toBe(expected);
});

test("reduced motion: rows reorder without animation", async ({ page }) => {
  await openTable(page, { reducedMotion: "reduce" });
  await header(page, "Task").getByRole("button").click();
  await expect(header(page, "Task")).toHaveAttribute("aria-sort", "ascending");
  const running = () => page.evaluate(() => document.querySelector(".todo-table").getAnimations({ subtree: true }).length);
  expect(await running()).toBe(0);
  const before = await countOf(page, "done");
  await carryTo(page, page.locator(".todo-table-row").first(), statusTab(page, "done"));
  await page.mouse.up();
  await expect.poll(() => countOf(page, "done")).toBe(before + 1);
  expect(await running()).toBe(0);
});

for (const width of [1280, 390]) {
  for (const theme of ["noyau", "light"]) {
    test(`interface audit at ${width} px, ${theme}`, async ({ page }) => {
      await openTable(page, { width, height: width === 390 ? 844 : 800, theme });
      const audit = () => auditUi(page, { scope: ".todo-table" });
      expect(await audit()).toEqual([]);
      await page.screenshot({ path: shotPath(`tasks-list-${width}-${theme}.png`) });
      await page.locator(".todo-table-row .nyp-check").nth(1).click();
      await expect(page.locator(".todo-table-bulk")).toBeVisible();
      await page.waitForFunction(() => !document.querySelector(".todo-table").getAnimations({ subtree: true }).length);
      expect(await audit()).toEqual([]);
      await page.screenshot({ path: shotPath(`tasks-list-${width}-${theme}-selected.png`) });
      await page.locator(".todo-table-bulk").getByRole("button", { name: "Delete" }).click();
      expect(await audit()).toEqual([]);
      const confirm = await page.locator(".todo-table-bulk").getByRole("button", { name: "Delete" }).boundingBox();
      expect(confirm.x + confirm.width).toBeLessThanOrEqual(width);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "New task", exact: true }).click();
      await page.waitForFunction(() => !document.querySelector(".todo-table").getAnimations({ subtree: true }).length);
      expect(await audit()).toEqual([]);
      // Phone: no grip, the status list in each row does the same job.
      if (width === 390) {
        await page.keyboard.press("Escape");
        await page.locator(".todo-table-row .nyp-check").nth(1).click();
        // Everything past the edge is reachable, and the fade says so.
        const strip = page.locator(".todo-table-tabs");
        await expect(strip).toHaveAttribute("data-more-end", "");
        await statusTab(page, "done").click();
        await expect(strip).toHaveAttribute("data-more-start", "");
        await expect(statusTab(page, "done")).toBeInViewport({ ratio: 1 });
        await page.locator(".todo-table-tab").first().click();
        await expect(page.locator(".todo-table-grip").first()).toBeHidden();
        const before = await countOf(page, "done");
        await page.locator(".todo-table-row .todo-table-status button").first().click();
        await page.getByRole("option", { name: "Done" }).click();
        await expect.poll(() => countOf(page, "done")).toBe(before + 1);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  }
}
