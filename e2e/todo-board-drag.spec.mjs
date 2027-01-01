// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedDemo, seedStorage } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// The board: cards move by pointer, long press or keyboard; both counts follow the card before it lands.
test.use({ serviceWorkers: "block" });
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

for (const reducedMotion of ["no-preference"]) {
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

for (const input of ["mouse"]) test(`a refused save puts the card back as the error shows, ${input}`, async ({ browser }) => {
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
