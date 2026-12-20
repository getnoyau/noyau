// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo, seedStorage } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// The board: cards move by pointer, long press or keyboard; both counts follow the card before it lands.
test.use({ serviceWorkers: "block" });
// The *N reference keeps a 22 px drawing in the list; elsewhere its hit area is 40 px (::before).
const IGNORE = [".todo-ref-pill"];
const DRAG_STEPS = 10;

async function open(browser, { width = 1280, theme = "noyau", reducedMotion = "no-preference" } = {}) {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, locale: "en-US", serviceWorkers: "block", reducedMotion });
  const page = await context.newPage();
  await seedDemo(page, { theme, lang: "en" });
  await page.goto("/?demo=1&view=todos");
  await page.getByRole("button", { name: /^All tasks/ }).first().click();
  await page.locator(".todo-board-card").first().waitFor();
  await waitForAnimations(page);
  const column = (status) => page.locator(`.todo-board-column[data-drop-status="${status}"]`);
  const count = (status) => column(status).locator(".task-column-count .ny-roll-text");
  const counts = async () => Object.fromEntries(await Promise.all(["todo", "doing"].map(async (status) => [status, Number(await count(status).textContent())])));
  return { context, page, column, count, counts };
}

async function grab(page, card) {
  const box = await card.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
}

async function carryTo(page, target) {
  const box = await target.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 60, { steps: DRAG_STEPS });
}

for (const reducedMotion of ["no-preference", "reduce"]) {
  test(`mouse drag moves a card and both counts, motion ${reducedMotion}`, async ({ browser }) => {
    const { context, page, column, count, counts } = await open(browser, { reducedMotion });
    const before = await counts();
    const card = column("todo").locator(".todo-board-card").first();
    const id = await card.getAttribute("data-todo-id");
    await grab(page, card);
    await carryTo(page, column("doing"));
    // Still held: a slot shows the landing place and both columns already count the card there.
    await expect(page.locator(".task-ghost")).toHaveCount(1);
    await expect(column("doing").locator(".task-drop-slot")).toBeVisible();
    await expect(count("todo")).toHaveText(String(before.todo - 1));
    await expect(count("doing")).toHaveText(String(before.doing + 1));
    const slot = await column("doing").locator(".task-drop-slot").boundingBox();
    await page.mouse.up();
    const landed = column("doing").locator(`[data-todo-id="${id}"]`);
    await expect(page.locator(".task-ghost-layer, .task-drop-slot, .is-landing")).toHaveCount(0);
    await expect(landed).toBeVisible();
    expect(Math.abs((await landed.boundingBox()).y - slot.y)).toBeLessThanOrEqual(1);
    expect(await counts()).toEqual({ todo: before.todo - 1, doing: before.doing + 1 });
    // The drop is not a click: no title opened.
    await expect(page.locator(".todo-text-input:focus")).toHaveCount(0);
    if (reducedMotion === "reduce") expect(await page.evaluate(() => document.getAnimations().filter((item) => item.id === "flip").length)).toBe(0);
    await context.close();
  });
}

test("Escape and a drop outside the board leave the card where it was", async ({ browser }) => {
  const { context, page, column, counts } = await open(browser);
  const before = await counts();
  const card = column("todo").locator(".todo-board-card").first();
  const id = await card.getAttribute("data-todo-id");
  await grab(page, card);
  await carryTo(page, column("doing"));
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".task-ghost-layer")).toHaveCount(0);
  expect(await counts()).toEqual(before);
  await grab(page, card);
  await page.mouse.move(400, 100, { steps: DRAG_STEPS });
  await page.mouse.up();
  await expect(page.locator(".task-ghost-layer")).toHaveCount(0);
  expect(await counts()).toEqual(before);
  await expect(column("todo").locator(".todo-board-card").first()).toHaveAttribute("data-todo-id", id);
  await context.close();
});

test("keyboard: arrows reach a card, Space lifts and drops it, Escape cancels, each step is announced", async ({ browser }) => {
  const { context, page, column, counts } = await open(browser);
  const before = await counts();
  const status = page.locator(".todo-board-wrap [role=status][aria-live]");
  const cards = column("todo").locator(".todo-board-card");
  await cards.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(cards.nth(1)).toBeFocused();
  const id = await cards.nth(1).getAttribute("data-todo-id");
  const moving = page.locator(`[data-todo-id="${id}"]`);

  await page.keyboard.press("Space");
  await expect(moving).toHaveClass(/is-lifted/);
  await expect(status).toContainText("lifted");
  await page.keyboard.press("ArrowRight");
  await expect(column("doing").locator(`[data-todo-id="${id}"]`)).toBeFocused();
  await expect(status).toContainText(`In progress, position 1 of ${before.doing + 1}`);
  await page.keyboard.press("Escape");
  await expect(column("todo").locator(`[data-todo-id="${id}"]`)).toBeFocused();
  await expect(status).toContainText("cancelled");
  expect(await counts()).toEqual(before);

  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect(column("doing").locator(`[data-todo-id="${id}"]`)).toBeFocused();
  await expect(moving).not.toHaveClass(/is-lifted/);
  await expect(status).toContainText("dropped");
  expect(await counts()).toEqual({ todo: before.todo - 1, doing: before.doing + 1 });

  // Enter edits the title in place, Enter again saves it and gives focus back to the card.
  await page.keyboard.press("Enter");
  await expect(moving.locator(".todo-text-input")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Renamed in place");
  await page.keyboard.press("Enter");
  await expect(moving).toBeFocused();
  await expect(moving.locator(".todo-text-preview")).toHaveText("Renamed in place");
  await context.close();
});

test("tasks are added in the column, several in a row", async ({ browser }) => {
  const { context, column, counts } = await open(browser);
  const before = await counts();
  await column("doing").getByRole("button", { name: "Add task", exact: true }).click();
  const field = column("doing").locator(".task-column-composer input");
  for (const text of ["First quick task", "Second quick task"]) { await field.fill(text); await field.press("Enter"); await expect(column("doing").locator(".todo-text-preview", { hasText: text })).toBeVisible(); }
  await expect(field).toBeFocused();
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  expect((await counts()).doing).toBe(before.doing + 2);
  await context.close();
});

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`board audit ${width} px, ${theme}`, async ({ browser }, info) => {
    const { context, page } = await open(browser, { width, theme });
    const touchMin = width < 760 ? 40 : 24;
    const card = page.locator(".todo-board-card:visible").first();
    if (width >= 760) await card.hover();
    expect(await auditUi(page, { scope: ".todos-page", touchMin, ignore: IGNORE })).toEqual([]);
    await page.screenshot({ path: info.outputPath("board.png") });
    // The first demo card may already have a date: the same form adds or edits it.
    // Due date set in the card, then the composer: the two inline forms.
    await card.locator(".todo-card-menu-trigger").click();
    await page.getByRole("button", { name: /due date$/i }).click();
    await page.locator(".task-column-add:visible").first().click();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".todo-board", touchMin, ignore: IGNORE })).toEqual([]);
    await page.screenshot({ path: info.outputPath("forms.png") });
    await card.locator(".task-card-dates button").nth(1).click();
    await expect(card.locator(".task-card-facts button").first()).toHaveText(/^[A-Z][a-z]{2} \d{1,2}(, \d{4})?$/);
    await context.close();
  });
}

test("the add bar picks an assignee from the shared list and Add never looks disabled", async ({ browser }) => {
  const { context, page, column } = await open(browser);
  const bar = page.locator(".todo-add");
  const add = bar.getByRole("button", { name: "Add", exact: true });
  await expect(bar.locator("select")).toHaveCount(0);
  await expect(add).toBeEnabled();
  await add.click();
  await expect(bar.locator("input")).toBeFocused();
  await bar.locator(".ny-menu-select-trigger").click();
  await expect(page.getByRole("option", { selected: true })).toHaveCount(1);
  expect(await auditUi(page, { scope: ".todo-add", touchMin: 24 })).toEqual([]);
  await page.keyboard.press("Escape");
  await bar.locator("input").fill("From the add bar");
  await add.click();
  await expect(column("todo").locator(".todo-text-preview", { hasText: "From the add bar" })).toBeVisible();
  await context.close();
});

for (const input of ["mouse", "keyboard"]) test(`a refused save puts the card back as the error shows, ${input}`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  await seedStorage(page, { lang: "en" });
  const profile = { id: "alex", name: "Alex", theme: "noyau", primary: true, hasPassword: true };
  const todos = [{ id: "todo-1", text: "Book the train", status: "todo", priority: "high", createdAt: "2026-11-20T10:00:00.000Z" }];
  const answers = { "/api/auth/session": { authenticated: true, profile }, "/api/profiles": { profiles: [profile], activeProfileId: "alex" }, "/api/sessions": { sessions: [], quotas: {}, assistants: {} }, "/api/projects": { projects: [] }, "/api/modules": { modules: [], proposals: [] }, "/api/todos": { todos, folders: [] } };
  let refuse;
  const isRefused = new Promise((resolve) => { refuse = resolve; });
  await page.route("**/api/**", async (route) => {
    if (route.request().method() === "PATCH") { await isRefused; return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Save refused" }) }); }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answers[new URL(route.request().url()).pathname] || {}) });
  });
  await page.goto("/?view=todos");
  await page.getByRole("button", { name: /^All tasks/ }).first().click();
  const card = (status) => page.locator(`.todo-board-column[data-drop-status="${status}"] [data-todo-id="todo-1"]`);
  await expect(card("todo")).toBeVisible();
  if (input === "mouse") {
    await grab(page, card("todo"));
    await carryTo(page, page.locator('.todo-board-column[data-drop-status="review"]'));
    await page.mouse.up();
  } else {
    await card("todo").focus();
    for (const key of ["Space", "ArrowRight", "Space"]) await page.keyboard.press(key);
  }
  await expect(card("review")).toBeVisible();
  refuse();
  await expect(page.getByRole("alert")).toHaveText("Save refused");
  // Well under the 15 s refresh, which would put it back anyway.
  await expect(card("todo")).toBeVisible({ timeout: 1000 });
  await expect(card("review")).toHaveCount(0);
  if (input === "keyboard") await expect(card("todo")).toBeFocused();
  await context.close();
});

// Board on a fake server that saves moves, until it goes down.
async function savingBoard(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  await seedStorage(page, { lang: "en" });
  const profile = { id: "alex", name: "Alex", theme: "noyau", primary: true, hasPassword: true };
  const todos = ["Book the train", "Call the hotel"].map((text, index) => ({ id: `todo-${index + 1}`, text, status: "todo", completed: false, priority: "high", createdAt: "2026-11-20T10:00:00.000Z" }));
  const answers = { "/api/auth/session": { authenticated: true, profile }, "/api/profiles": { profiles: [profile], activeProfileId: "alex" }, "/api/sessions": { sessions: [], quotas: {}, assistants: {} }, "/api/projects": { projects: [] }, "/api/modules": { modules: [], proposals: [] }, "/api/todos": { todos, folders: [] } };
  const server = { todos, isDown: false };
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (server.isDown && pathname.startsWith("/api/todos")) return json(503, { error: "Unavailable" });
    if (route.request().method() === "PATCH") {
      const todo = todos.find((item) => pathname.endsWith(item.id));
      const changes = route.request().postDataJSON();
      Object.assign(todo, changes, { completed: (changes.status || todo.status) === "done", activityAt: new Date().toISOString() });
      return json(200, { todo, todos, folders: [] });
    }
    return json(200, answers[pathname] || {});
  });
  await page.goto("/?view=todos");
  await page.getByRole("button", { name: /^All tasks/ }).first().click();
  const card = (id, status) => page.locator(`.todo-board-column[data-drop-status="${status}"] [data-todo-id="${id}"]`);
  const moveRight = async (id, from, to) => {
    await card(id, from).focus();
    for (const key of ["Space", "ArrowRight", "Space"]) await page.keyboard.press(key);
    await expect(card(id, to)).toBeVisible();
    // Let the answer reach the screen too: an older list used to come back with it.
    await page.waitForTimeout(300);
  };
  const reconnect = async () => { server.isDown = false; await page.evaluate(() => window.dispatchEvent(new Event("online"))); };
  return { context, page, server, card, moveRight, reconnect };
}

test("a move queued while the server fails leaves the moves already saved in place", async ({ browser }) => {
  const { context, server, card, moveRight, reconnect } = await savingBoard(browser);
  await moveRight("todo-1", "todo", "review");
  server.isDown = true;
  await moveRight("todo-2", "todo", "review");
  for (const id of ["todo-1", "todo-2"]) await expect(card(id, "review")).toBeVisible();
  await reconnect();
  await expect.poll(() => server.todos.map((todo) => todo.status)).toEqual(["review", "review"]);
  for (const id of ["todo-1", "todo-2"]) await expect(card(id, "review")).toBeVisible();
  await context.close();
});

test("a card moved twice while the server fails ends at its last place, without a conflict", async ({ browser }) => {
  const { context, page, server, card, moveRight, reconnect } = await savingBoard(browser);
  server.isDown = true;
  await moveRight("todo-1", "todo", "review");
  await moveRight("todo-2", "todo", "review");
  await moveRight("todo-1", "review", "done");
  await reconnect();
  await expect.poll(() => server.todos.map((todo) => todo.status)).toEqual(["done", "review"]);
  await expect(card("todo-1", "done")).toBeVisible();
  await expect(card("todo-2", "review")).toBeVisible();
  await expect(page.locator(".nys-button.nys-conflict")).toHaveCount(0);
  await context.close();
});

test("phone: the folder name is the title beside its icon, cut with an ellipsis when long", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  await seedDemo(page, { theme: "light", lang: "en", local: { "noyau:demo": "heavy" } });
  await page.goto("/?demo=heavy&view=todos");
  await page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first().click();
  const title = page.locator(".todo-header-title-row h2");
  await expect(title).toContainText("Atlas");
  const icon = await page.locator(".todo-header-project-logo").boundingBox();
  const box = await title.boundingBox();
  expect(Math.abs(icon.y + icon.height / 2 - (box.y + box.height / 2))).toBeLessThanOrEqual(1);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await title.evaluate((node) => getComputedStyle(node).textOverflow)).toBe("ellipsis");
  expect(await auditUi(page, { scope: ".todos-hero", touchMin: 40 })).toEqual([]);
  await context.close();
});
