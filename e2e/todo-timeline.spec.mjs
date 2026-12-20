// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Timeline view of the Tasks page: bars from start to due date, moved and resized by pointer, finger or keyboard.
// Demo dates follow the clock: each test gives the Atlas tasks fixed ones through the app's own API module.
test.use({ serviceWorkers: "block", timezoneId: "Europe/Paris" });

const NOW = "2026-11-10T10:00:00+01:00";
const DATES = {
  "demo-todo-7": { text: "Holiday menu launch", status: "done", startDate: "2026-10-05", dueDate: "2026-11-01" },
  "demo-todo-8": { text: "Mobile order v3", status: "doing", startDate: "2026-10-12", dueDate: "2026-11-29" },
  "demo-todo-1": { text: "Rewards redesign", status: "doing", startDate: "2026-10-26", dueDate: "2026-12-06" },
  "demo-todo-9": { text: "Payment terminal rollout", status: "todo", startDate: "2026-11-16", dueDate: "2026-12-13" },
  "demo-todo-10": { text: "Gift cards", status: "todo", dueDate: "2026-12-02" },
  "demo-todo-5": { startDate: null, dueDate: null },
};

const UNDATED = ["Seattle opening checklist", "Barista training videos"];

async function open(browser, { width = 1280, theme = "noyau", reducedMotion = "no-preference" } = {}) {
  const isPhone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: isPhone ? 844 : 900 }, isMobile: isPhone, hasTouch: isPhone, locale: "en-US", timezoneId: "Europe/Paris", reducedMotion, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(NOW) });
  await page.addInitScript((value) => {
    localStorage.setItem("noyau:lang", "en");
    localStorage.setItem("noyau:theme", value);
    localStorage.setItem("noyau:demo-theme", value);
  }, theme);
  await page.goto("/?demo=1&view=todos");
  await page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first().waitFor();
  await page.evaluate(async ({ dates, undated }) => {
    const { api } = await import("/src/app/api.js");
    for (const [id, changes] of Object.entries(dates)) await api(`/api/todos/${id}`, { method: "PATCH", body: JSON.stringify(changes) });
    const { folderId, projectId, assignee } = (await api("/api/todos")).todos.find((todo) => todo.id === "demo-todo-1");
    for (const text of undated) {
      await api("/api/todos", { method: "POST", body: JSON.stringify({ text, folderId, projectId, assignee, priority: "medium" }) });
      // Demo ids come from the clock: two in the same millisecond would be equal.
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    document.dispatchEvent(new Event("visibilitychange"));
  }, { dates: DATES, undated: UNDATED });
  await page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first().click();
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await bar(page, "Mobile order v3").waitFor();
  await waitForAnimations(page);
  return { context, page };
}

const bar = (page, title) => page.locator(".nytl-bar").filter({ hasText: title });
const fill = (page, title) => bar(page, title).locator(".nytl-fill");
const savedDates = (page, id) => page.evaluate(async (todoId) => {
  const { api } = await import("/src/app/api.js");
  const todo = (await api("/api/todos")).todos.find((item) => item.id === todoId);
  return [todo.startDate || null, todo.dueDate || null];
}, id);
const dayWidth = (page) => page.locator(".nytl-canvas").evaluate((node) => Number.parseFloat(node.style.getPropertyValue("--nytl-day")));

for (const { width, theme } of [{ width: 1280, theme: "noyau" }, { width: 1280, theme: "light" }, { width: 390, theme: "noyau" }, { width: 390, theme: "light" }]) {
  test(`timeline audit ${width} px, ${theme}`, async ({ browser }, info) => {
    const { context, page } = await open(browser, { width, theme });
    const touchMin = width < 760 ? 36 : 24;
    await page.screenshot({ path: info.outputPath("quarter.png") });
    expect((await fill(page, "Gift cards").boundingBox()).width).toBeGreaterThanOrEqual(20);
    expect(await auditUi(page, { scope: ".nytl-layout", touchMin })).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    await page.getByRole("radio", { name: "Month" }).click();
    await expect.poll(() => dayWidth(page)).toBeGreaterThan(13);
    await waitForAnimations(page);
    await page.screenshot({ path: info.outputPath("month.png") });
    expect(await auditUi(page, { scope: ".nytl-layout", touchMin })).toEqual([]);

    await bar(page, "Mobile order v3").click({ position: { x: 60, y: 16 } });
    await waitForAnimations(page);
    await page.screenshot({ path: info.outputPath("popover.png") });
    expect(await auditUi(page, { scope: ".nytl-popover", touchMin })).toEqual([]);
    await context.close();
  });
}

// Presses at `from` (fraction of the bar's width), moves by whole days and stays pressed.
async function pressAndMove(page, title, days, from = 0.5) {
  const box = await fill(page, title).boundingBox();
  const x = box.x + box.width * from + (from === 1 ? -3 : from === 0 ? 3 : 0);
  const y = box.y + box.height / 2;
  const step = await dayWidth(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (days * step) / 2, y, { steps: 4 });
  await page.mouse.move(x + days * step, y, { steps: 6 });
}

test("pointer: move, resize either end, cancel and undo change the dates", async ({ browser }) => {
  const { context, page } = await open(browser);
  const id = "demo-todo-1";

  await pressAndMove(page, "Rewards redesign", 14);
  await expect(page.locator(".nytl-tip")).toHaveText("Nov 9 – Dec 20 · 6 wks");
  expect(await savedDates(page, id)).toEqual(["2026-10-26", "2026-12-06"]);
  await page.mouse.up();
  await expect.poll(() => savedDates(page, id)).toEqual(["2026-11-09", "2026-12-20"]);
  await expect(page.locator(".nytl-popover")).toHaveCount(0);
  await expect(page.locator('.nytl-note [role="status"]')).toHaveText("Rewards redesign: Nov 9 – Dec 20 · 6 wks");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => savedDates(page, id)).toEqual(["2026-10-26", "2026-12-06"]);
  await waitForAnimations(page);

  await pressAndMove(page, "Rewards redesign", -5, 1);
  await page.mouse.up();
  await expect.poll(() => savedDates(page, id)).toEqual(["2026-10-26", "2026-12-01"]);
  await waitForAnimations(page);
  await pressAndMove(page, "Rewards redesign", 3, 0);
  await page.mouse.up();
  await expect.poll(() => savedDates(page, id)).toEqual(["2026-10-29", "2026-12-01"]);
  await waitForAnimations(page);

  const before = await fill(page, "Rewards redesign").boundingBox();
  await pressAndMove(page, "Rewards redesign", 10);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await waitForAnimations(page);
  expect(await savedDates(page, id)).toEqual(["2026-10-29", "2026-12-01"]);
  expect((await fill(page, "Rewards redesign").boundingBox()).x).toBeCloseTo(before.x, 0);

  // A task with only a due date keeps one date when moved.
  await pressAndMove(page, "Gift cards", 4);
  await page.mouse.up();
  await expect.poll(() => savedDates(page, "demo-todo-10")).toEqual([null, "2026-12-06"]);
  await context.close();
});

test("keyboard: arrows move and resize the focused bar, then save once", async ({ browser }) => {
  const { context, page } = await open(browser);
  await bar(page, "Mobile order v3").focus();
  await page.keyboard.press("ArrowDown");
  await expect(bar(page, "Rewards redesign")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(page.locator(".nytl-tip")).toHaveText("Oct 28 – Dec 7 · 41 days");
  await expect.poll(() => savedDates(page, "demo-todo-1")).toEqual(["2026-10-28", "2026-12-07"]);
  await expect(page.locator('.nytl-note [role="status"]')).toHaveText("Rewards redesign: Oct 28 – Dec 7 · 41 days");
  await expect(bar(page, "Rewards redesign")).toBeFocused();
  // Leaving the bar saves at once.
  await page.keyboard.press("PageDown");
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => savedDates(page, "demo-todo-1")).toEqual(["2026-11-04", "2026-12-14"]);

  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Edit “Mobile order v3”" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar(page, "Mobile order v3")).toBeFocused();
  await context.close();
});

for (const reducedMotion of ["no-preference", "reduce"]) {
  test(`scale: Month stretches the bars around today, motion ${reducedMotion}`, async ({ browser }) => {
    const { context, page } = await open(browser, { reducedMotion });
    const trace = await page.evaluate(async () => {
      const today = document.querySelector(".nytl-today");
      const fills = document.querySelectorAll(".nytl-fill");
      const read = () => ({ today: today.getBoundingClientRect().x, width: fills[1].getBoundingClientRect().width });
      const steps = [read()];
      [...document.querySelectorAll('.nytl-head [role="radio"]')].find((radio) => radio.textContent === "Month").click();
      for (let frame = 0; frame < 40; frame += 1) { await new Promise(requestAnimationFrame); steps.push(read()); }
      return steps;
    });
    const widths = trace.map((step) => Math.round(step.width));
    expect(widths.at(-1)).toBeGreaterThan(widths[0] * 2.5);
    for (const step of trace) expect(Math.abs(step.today - trace[0].today)).toBeLessThan(2);
    const between = new Set(widths.filter((width) => width > widths[0] && width < widths.at(-1)));
    if (reducedMotion === "reduce") expect(between.size).toBe(0);
    else expect(between.size).toBeGreaterThan(2);
    await page.reload();
    await page.locator(".todo-view-switcher").waitFor();
    await expect(page.getByRole("radio", { name: "Month" })).toBeChecked();
    await context.close();
  });
}

test("tasks without dates wait aside and can be scheduled, created and edited in place", async ({ browser }) => {
  const { context, page } = await open(browser);
  const undated = page.locator(".nytl-undated-item");
  const total = await undated.count();
  expect(total).toBe(UNDATED.length);
  const title = (await undated.first().locator(".nytl-title").textContent()).trim();

  // Dropped on a day: one week from there. The ghost and the target show while dragging.
  const item = await undated.first().locator(".nytl-title").boundingBox();
  const today = await page.locator(".nytl-today").boundingBox();
  const step = await dayWidth(page);
  await page.mouse.move(item.x + 20, item.y + 8);
  await page.mouse.down();
  await page.mouse.move(today.x + 7 * step, today.y + 60, { steps: 8 });
  await expect(page.locator(".nytl-ghost")).toBeVisible();
  await expect(page.locator(".nytl-drop")).toHaveText("Nov 17 – Nov 23 · 1 wk");
  await page.mouse.up();
  await expect(bar(page, title)).toHaveAttribute("aria-label", /Nov 17 – Nov 23 · 1 wk/);
  await expect(undated).toHaveCount(total - 1);

  await bar(page, title).click();
  const details = page.locator(".nytl-popover");
  await details.getByLabel("Due date").fill("2026-11-12");
  await expect(details.getByLabel("Start date")).toHaveValue("2026-11-12");
  await details.getByRole("button", { name: "Remove dates" }).click();
  await expect(undated).toHaveCount(total);
  await page.getByRole("button", { name: `Schedule “${title}” from today` }).click();
  await expect(bar(page, title)).toHaveAttribute("aria-label", /Nov 10 – Nov 16 · 1 wk/);

  await page.getByRole("button", { name: "Add a task" }).click();
  await page.getByPlaceholder("New task, one week from today").fill("Loyalty survey");
  await page.keyboard.press("Enter");
  await expect(bar(page, "Loyalty survey")).toHaveAttribute("aria-label", /Nov 10 – Nov 16 · 1 wk, Planned/);

  await page.getByRole("button", { name: /^Planned/ }).click();
  await expect(bar(page, "Loyalty survey")).toHaveCount(0);
  await expect(bar(page, "Mobile order v3")).toBeVisible();
  await context.close();
});

test("phone: a long press moves a bar, a swipe scrolls the timeline", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "Touch sequences need the Chromium protocol");
  const { context, page } = await open(browser, { width: 390 });
  const client = await context.newCDPSession(page);
  const touch = (type, x, y) => client.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const target = bar(page, "Rewards redesign");
  await target.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.querySelector(".nytl-rows").scrollIntoView({ block: "center" }));
  const scroll = () => page.locator(".nytl-scroller").evaluate((node) => node.scrollLeft);
  const row = await target.boundingBox();
  const x = 200;
  const y = row.y + row.height / 2;

  const before = await scroll();
  await touch("touchStart", x, y);
  for (let move = 1; move <= 6; move += 1) await touch("touchMove", x - move * 12, y);
  await touch("touchEnd");
  await expect.poll(scroll).toBeGreaterThan(before + 20);
  expect(await savedDates(page, "demo-todo-1")).toEqual(["2026-10-26", "2026-12-06"]);
  // The swipe glides on: "Today" waits for the end, or the glide moves the view again.
  let last = null;
  await expect.poll(async () => { const still = last === (last = await scroll()); return still; }, { intervals: [150] }).toBe(true);
  await page.getByRole("button", { name: "Show today" }).click();
  await expect.poll(async () => Math.abs((await scroll()) - before)).toBeLessThan(3);

  const step = await dayWidth(page);
  await touch("touchStart", x, y);
  await expect(page.locator(".nytl-row[data-dragging]")).toHaveCount(1);
  for (let move = 1; move <= 7; move += 1) await touch("touchMove", x + move * step, y);
  await expect(page.locator(".nytl-tip")).toHaveText("Nov 2 – Dec 13 · 6 wks");
  await touch("touchEnd");
  await expect.poll(() => savedDates(page, "demo-todo-1")).toEqual(["2026-11-02", "2026-12-13"]);
  await context.close();
});

test("the Today pill never cuts a week label, on any weekday", async ({ browser }) => {
  const { context, page } = await open(browser);
  for (const zoom of ["Quarter", "Month"]) {
    await page.getByRole("radio", { name: zoom }).click();
    for (let day = 9; day < 16; day++) {
      await page.clock.setFixedTime(new Date(`2026-11-${String(day).padStart(2, "0")}T10:00:00+01:00`));
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      const canvas = page.locator(".nytl-canvas");
      await expect.poll(() => canvas.evaluate((el) => Number(el.querySelector(".nytl-today").style.getPropertyValue("--nytl-s")))).toBe(Date.UTC(2026, 10, day) / 86_400_000);
      await waitForAnimations(page);
      const cut = await canvas.evaluate((el) => {
        const pill = el.querySelector(".nytl-today span").getBoundingClientRect();
        return [...el.querySelectorAll(".nytl-week")].filter((week) => {
          const range = document.createRange(); range.selectNodeContents(week);
          const box = range.getBoundingClientRect();
          return box.left < pill.right && box.right > pill.left;
        }).map((week) => week.textContent);
      });
      expect(cut, `${zoom}, November ${day}`).toEqual([]);
    }
  }
  await context.close();
});

test("the demo opens on a filled timeline, around today", async ({ page }) => {
  await page.goto("/?demo=1&view=todos&lang=en");
  await page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first().click();
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(page.locator(".nytl-bar")).toHaveCount(5);
  await expect(page.locator(".nytl-undated-item")).toHaveCount(1);
  const today = await page.locator(".nytl-today").boundingBox();
  const running = await fill(page, "Pay in three instalments").boundingBox();
  expect(running.x).toBeLessThan(today.x);
  expect(running.x + running.width).toBeGreaterThan(today.x);
});
