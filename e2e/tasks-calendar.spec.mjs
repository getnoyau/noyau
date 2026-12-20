// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shiftClock } from "./helpers/clock.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { CDP_ONLY } from "./helpers/touch.mjs";

// Tasks > Calendar, week view: what is dragged, typed or deleted on the grid is what the server stores.
// Parallel: every worker starts its own server, so a test never sees the tasks of another.
const HOUR_PX = 48;
const HOLD_MS = 450;
const ADD_BAR_GAP_PX = 12;
// A missing control fails in seconds, not at the end of the test.
const ACTION_TIMEOUT_MS = 15_000;
const NOW = { hours: 10, minutes: 8 };
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

const iso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const shift = (date, count) => { const next = new Date(date); next.setDate(next.getDate() + count); return next; };
const today = new Date();
const monday = shift(today, -((today.getDay() + 6) % 7));
const weekday = (index) => iso(shift(monday, index));

let noyau;
let seedContext;
test.describe.configure({ mode: "parallel", timeout: 60_000 });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
  seedContext = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(seedContext);
});
test.afterAll(async () => { await seedContext?.close(); await noyau?.stop(); });

const request = (method, url, body) => noyau.api(seedContext, method, url, body);
const stored = async (text) => (await request("GET", "/api/todos")).todos.find((todo) => todo.text === text);

async function seed() {
  for (const todo of (await request("GET", "/api/todos")).todos) await request("DELETE", `/api/todos/${todo.id}`);
  const { projects } = await request("GET", "/api/projects");
  const ids = {};
  for (const name of ["Store ops", "Team", "Suppliers", "Personal"]) ids[name] = (projects.find((project) => project.name === name) || (await request("POST", "/api/projects", { name })).project).id;
  const add = (text, day, dueTime, project) => request("POST", "/api/todos", { text, dueDate: day, dueTime, projectId: project ? ids[project] : undefined, force: true });
  await add("Weekly ops sync", weekday(0), "09:00", "Store ops");
  await add("Order review", weekday(0), "13:00", "Suppliers");
  await add("Barista training", weekday(1), "08:30", "Team");
  await add("Menu check", weekday(1), "09:15", "Store ops");
  await add("Lunch with Sofia", weekday(1), "12:00", "Personal");
  await add("Payroll review", weekday(2), "14:00", "Store ops");
  await add("Shift lead interview with a very long name", weekday(3), "10:00", "Team");
  await add("Inventory count", weekday(4), "08:00", "Store ops");
  await add("Renew the lease", weekday(2), null, "Personal");
  for (const index of [1, 2, 3, 4]) await add(`Invoice ${index}`, weekday(4), null, "Suppliers");
}

async function open(browser, { viewport = DESKTOP, theme = "noyau", ...options } = {}) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760, isMobile: viewport.width < 760, locale: "en-US", ...options });
  await noyau.login(context);
  await noyau.api(context, "PATCH", "/api/profiles/admin", { theme }); // the profile theme wins over local storage
  await seedStorage(context, { lang: "en", theme });
  await context.addInitScript(shiftClock, NOW);
  const page = await context.newPage();
  page.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await page.goto(`${noyau.url}/?view=todos`);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.locator(".nywk-grid").waitFor();
  // The legend lists the projects of the loaded tasks, also when the days shown have none.
  await expect(page.getByRole("group", { name: "Show one project" })).toBeVisible();
  return { context, page };
}

const task = (page, name) => page.locator(".nywk-event").filter({ hasText: name }).first();
const middle = async (locator) => { const box = await locator.boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }; };
const columnWidth = async (page) => { const box = await page.locator(".nywk-grid").boundingBox(); return box.width / await page.locator(".nywk-day").count(); };
// Slot of a day and time, in page coordinates.
const slot = async (page, day, hour) => { const box = await page.locator(".nywk-grid").boundingBox(); const width = await columnWidth(page); return { x: box.x + (day + 0.5) * width, y: box.y + hour * HOUR_PX }; };

for (const { viewport, theme } of [{ viewport: DESKTOP, theme: "noyau" }, { viewport: DESKTOP, theme: "light" }, { viewport: PHONE, theme: "noyau" }, { viewport: PHONE, theme: "light" }]) {
  test(`audit of the week, the details and the month, ${viewport.width} px, ${theme}`, async ({ browser }) => {
    await seed();
    const { context, page } = await open(browser, { viewport, theme });
    const touchMin = viewport.width < 760 ? 40 : 24;
    const name = `${viewport.width}-${theme}`;
    // The phone shows three days from today: step back to a day that has tasks.
    if (viewport.width < 760) {
      await expect(page.locator(".nywk-day")).toHaveCount(3);
      for (let guard = 0; guard < 4 && !await task(page, "Barista training").count(); guard += 1) await page.getByRole("button", { name: "Previous days" }).click();
    }
    await expect(task(page, "Barista training")).toBeVisible();
    // Same frame as the other task views: the switcher stays above, with this view pressed.
    await expect(page.locator(".todo-view-switcher button[aria-pressed=true]")).toHaveAccessibleName("Calendar");
    const edges = await page.evaluate(() => ({ switcher: document.querySelector(".todo-view-switcher").getBoundingClientRect().bottom, calendar: document.querySelector(".todo-calendar-panel").getBoundingClientRect().top }));
    expect(edges.switcher).toBeLessThan(edges.calendar);
    // Overlapping tasks: the later one lies on top, shifted, and keeps most of the width.
    const [under, over] = [await task(page, "Barista training").boundingBox(), await task(page, "Menu check").boundingBox()];
    expect(over.x).toBeGreaterThan(under.x + under.width * 0.2);
    expect(over.width).toBeGreaterThan(under.width * 0.6);
    expect(await auditUi(page, { scope: ".todo-calendar-panel", touchMin, ignore: [".nywk-cascade"] })).toEqual([]);
    await page.screenshot({ path: shotPath(`tasks-calendar-week-${name}.png`) });
    await task(page, "Lunch with Sofia").click();
    await expect(page.getByRole("dialog", { name: "Lunch with Sofia" })).toBeVisible();
    expect(await auditUi(page, { scope: ".nywk-popover", touchMin })).toEqual([]);
    if (viewport.width < 760) expect(await page.locator(".todo-command-more > summary").evaluate((element) => Math.ceil(element.getBoundingClientRect().right))).toBeLessThanOrEqual(viewport.width);
    await page.locator(".nywk-popover").evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
    await page.screenshot({ path: shotPath(`tasks-calendar-details-${name}.png`) });
    await page.keyboard.press("Escape");
    await page.getByRole("radio", { name: "Month" }).click();
    await expect(page.locator(".todo-calendar-grid")).toBeVisible();
    expect(await auditUi(page, { scope: ".nycal-header", touchMin })).toEqual([]);
    await page.screenshot({ path: shotPath(`tasks-calendar-month-${name}.png`) });
    await context.close();
  });
}

test("mouse drag: day and time follow by 15 minutes, all-day and back, Escape cancels", async ({ browser }) => {
  await seed();
  const { context, page } = await open(browser);
  const event = task(page, "Order review");
  const from = await middle(event);
  const width = await columnWidth(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // Two days later, 1 h 15 earlier.
  await page.mouse.move(from.x + width * 2, from.y - HOUR_PX * 1.25, { steps: 12 });
  await expect(page.locator(".nywk-ghost .nywk-event-time")).toHaveText("11:45 AM");
  await expect(page.locator(".nywk-placeholder")).toBeVisible();
  await page.screenshot({ path: shotPath("tasks-calendar-drag.png") });
  await page.mouse.up();
  await expect(page.locator(".nywk-ghost")).toHaveCount(0);
  await expect(event).toHaveAccessibleName(/11:45 AM/);
  await expect(page.locator(".nywk-popover, .nywk-draft")).toHaveCount(0);
  await expect.poll(async () => { const { dueDate, dueTime } = await stored("Order review"); return { dueDate, dueTime }; }).toEqual({ dueDate: weekday(2), dueTime: "11:45" });

  // To the all-day row of the next day: the time goes away.
  const timed = await middle(event);
  const allDay = await middle(page.locator(".nywk-all-day-cell").nth(3));
  await page.mouse.move(timed.x, timed.y);
  await page.mouse.down();
  await page.mouse.move(allDay.x, allDay.y, { steps: 12 });
  await expect(page.locator(".nywk-all-day-cell").nth(3)).toHaveClass(/nywk-target/);
  await page.mouse.up();
  await expect.poll(async () => { const { dueDate, dueTime } = await stored("Order review"); return { dueDate, dueTime }; }).toEqual({ dueDate: weekday(3), dueTime: null });

  // Escape while dragging puts it back.
  const before = await middle(task(page, "Payroll review"));
  await page.mouse.move(before.x, before.y);
  await page.mouse.down();
  await page.mouse.move(before.x + width, before.y, { steps: 6 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".nywk-ghost")).toHaveCount(0);
  expect(await stored("Payroll review")).toMatchObject({ dueDate: weekday(2), dueTime: "14:00" });
  await context.close();
});

test("keyboard: arrows move the focused task, past the week too, and announce it", async ({ browser }) => {
  await seed();
  const { context, page } = await open(browser);
  const event = task(page, "Payroll review");
  await event.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(event).toBeFocused();
  await expect(page.locator(".nywk [aria-live]")).toContainText("“Payroll review” moved to");
  await expect.poll(async () => { const { dueDate, dueTime } = await stored("Payroll review"); return { dueDate, dueTime }; }).toEqual({ dueDate: weekday(3), dueTime: "13:15" });
  for (let count = 0; count < 4; count += 1) await page.keyboard.press("ArrowRight");
  await expect(event).toBeFocused();
  await expect.poll(async () => (await stored("Payroll review")).dueDate).toBe(weekday(7));
  await context.close();
});

test("a click on an empty slot creates in place; details rename, retime and delete with undo", async ({ browser }) => {
  await seed();
  const { context, page } = await open(browser);
  const empty = await slot(page, 3, 14.6);
  await page.mouse.click(empty.x, empty.y);
  await expect(page.locator(".nywk-draft .nywk-event-time")).toHaveText("2:30 PM");
  await page.keyboard.type("Window display");
  await page.screenshot({ path: shotPath("tasks-calendar-create.png") });
  await page.keyboard.press("Enter");
  await expect(task(page, "Window display")).toBeVisible();
  await expect.poll(async () => stored("Window display")).toMatchObject({ dueDate: weekday(3), dueTime: "14:30" });

  // The press that closes the details creates nothing.
  await task(page, "Window display").click();
  const details = page.getByRole("dialog", { name: "Window display" });
  await expect(details).toBeVisible();
  const elsewhere = await slot(page, 1, 14.5);
  await page.mouse.click(elsewhere.x, elsewhere.y);
  await expect(details).toHaveCount(0);
  await expect(page.locator(".nywk-draft")).toHaveCount(0);

  await task(page, "Window display").click();
  await details.getByLabel("Task name").fill("Window layout");
  await page.keyboard.press("Enter");
  const renamed = page.getByRole("dialog", { name: "Window layout" });
  await renamed.getByLabel("Time").fill("16:15");
  await expect.poll(async () => stored("Window layout")).toMatchObject({ dueTime: "16:15" });

  await renamed.getByRole("button", { name: "Delete" }).click();
  await expect(task(page, "Window layout")).toHaveCount(0);
  await expect(page.locator(".nycal-toast")).toContainText("“Window layout” deleted");
  await page.locator(".nycal-toast").getByRole("button", { name: "Undo" }).click();
  await expect(task(page, "Window layout")).toBeVisible();
  await task(page, "Window layout").focus();
  await page.keyboard.press("Delete");
  await expect.poll(async () => stored("Window layout"), { timeout: 10_000 }).toBeUndefined();

  // Escape drops an unnamed task.
  await page.mouse.click(elsewhere.x, elsewhere.y);
  await expect(page.locator(".nywk-draft")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".nywk-draft")).toHaveCount(0);
  await context.close();
});

test("now line, project legend and a refused move", async ({ browser }) => {
  await seed();
  const { context, page } = await open(browser);
  await expect(page.locator(".nywk-now-chip")).toHaveText("10:08");
  await expect(page.locator(".nywk-now-line")).toBeVisible();
  await page.locator(".nycal-legend").getByRole("button", { name: "Team" }).click();
  await expect(task(page, "Barista training")).toBeVisible();
  await expect(task(page, "Payroll review")).toHaveCount(0);
  await page.locator(".nycal-legend").getByRole("button", { name: "Team" }).click();
  // A refused move goes back to its place and says why.
  await page.route("**/api/todos/*", (route) => (route.request().method() === "PATCH" ? route.fulfill({ status: 400, json: { error: "This list is locked." } }) : route.continue()));
  await task(page, "Payroll review").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".nycal-error")).toContainText("This list is locked.");
  await expect(task(page, "Payroll review")).toHaveAccessibleName(/2 PM/);
  expect((await stored("Payroll review")).dueDate).toBe(weekday(2));
  await context.close();
});

test("reduced motion: a dropped task does not slide", async ({ browser }) => {
  await seed();
  const { context, page } = await open(browser, { reducedMotion: "reduce" });
  const event = task(page, "Payroll review");
  await event.focus();
  await page.keyboard.press("ArrowRight");
  await expect(event).toBeFocused();
  expect(await event.evaluate((element) => element.getAnimations().filter((animation) => !(animation instanceof CSSTransition)).length)).toBe(0);
  await context.close();
});

test("phone: opens on today with the now line, steps by three days", async ({ browser }) => {
  await seed();
  for (const [text, day, dueTime] of [["Opening checks", 0, "08:30"], ["Stock delivery", 0, "11:00"], ["Window cleaning", 1, "09:30"], ["Bakery order", 2, null]]) await request("POST", "/api/todos", { text, dueDate: iso(shift(today, day)), dueTime, force: true });
  const { context, page } = await open(browser, { viewport: PHONE });
  const days = page.locator(".nywk-day b");
  const expectDays = (from) => expect(days).toHaveText([0, 1, 2].map((index) => String(shift(today, from + index).getDate())));
  await expectDays(0);
  await expect(page.locator(".nywk-day").first()).toHaveAttribute("aria-current", "date");
  await expect(page.locator(".nywk-now-line")).toBeInViewport();
  await expect(page.locator(".nycal-controls").getByRole("radio", { name: "3 days" })).toBeChecked();
  await expect(task(page, "Stock delivery")).toBeVisible();
  await page.screenshot({ path: shotPath("tasks-calendar-phone-today.png") });
  await page.getByRole("button", { name: "Next days" }).click();
  await expectDays(3);
  await page.getByRole("button", { name: "Previous days" }).click();
  await page.getByRole("button", { name: "Previous days" }).click();
  await expectDays(-3);
  await page.getByRole("button", { name: "Today" }).click();
  await expectDays(0);
  await context.close();
});

test("phone: press and hold lifts a task, a plain swipe scrolls", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", CDP_ONLY);
  await seed();
  const { context, page } = await open(browser, { viewport: PHONE });
  for (let guard = 0; guard < 4 && !await task(page, "Lunch with Sofia").count(); guard += 1) await page.getByRole("button", { name: "Previous days" }).click();
  const event = task(page, "Lunch with Sofia");
  await event.scrollIntoViewIfNeeded();
  const scroller = page.locator(".nywk-scroller");
  const cdp = await context.newCDPSession(page);
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
  const from = await middle(event);
  const scrolled = await scroller.evaluate((element) => element.scrollTop);

  await touch("touchStart", from.x, from.y);
  await page.waitForTimeout(HOLD_MS);
  await expect(page.locator(".nywk-ghost")).toBeVisible();
  for (let step = 1; step <= 8; step += 1) await touch("touchMove", from.x, from.y - (HOUR_PX * step) / 8);
  await page.screenshot({ path: shotPath("tasks-calendar-phone-drag.png") });
  await touch("touchEnd");
  await expect.poll(async () => (await stored("Lunch with Sofia")).dueTime).toBe("11:00");
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(scrolled);

  const again = await middle(event);
  await touch("touchStart", again.x, again.y);
  for (let step = 1; step <= 8; step += 1) await touch("touchMove", again.x, again.y - step * 10);
  await touch("touchEnd");
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(scrolled);
  expect((await stored("Lunch with Sofia")).dueTime).toBe("11:00");
  await context.close();
});

for (const viewport of [DESKTOP, PHONE]) {
  test(`folder: the calendar keeps its distance from the add bar, ${viewport.width} px`, async ({ browser }) => {
    await seed();
    const { context, page } = await open(browser, { viewport });
    const switcher = page.locator(".todo-view-switcher");
    await switcher.getByRole("button", { name: "Kanban", exact: true }).click();
    await page.locator(".todos-page").getByText("All tasks", { exact: true }).first().click();
    await switcher.getByRole("button", { name: "Calendar", exact: true }).click();
    await page.locator(".nywk-grid").waitFor();
    await expect(switcher.locator("button.active")).toHaveAccessibleName("Calendar");
    await switcher.evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)));
    await page.screenshot({ path: shotPath(`tasks-calendar-folder-${viewport.width}.png`) });
    const [bar, panel] = [await page.locator(".todo-add").boundingBox(), await page.locator(".nycal").boundingBox()];
    expect(panel.y - bar.y - bar.height).toBeCloseTo(ADD_BAR_GAP_PX, 1);
    expect(await auditUi(page, { scope: ".todos-page", ignore: [".nywk-cascade"] })).toEqual([]);
    await context.close();
  });
}
