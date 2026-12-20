// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// The phone toolbar holds Missions, every task view and Options on one row, each at 40 px.
const TARGET_MIN_PX = 40;
const VIEWS = ["Kanban", "Classic", "Calendar", "Timeline", ".MD", /^Issues/];

for (const theme of ["noyau", "light"]) {
  test(`phone view switcher at 390 px, ${theme}`, async ({ browser }, info) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "en-US", serviceWorkers: "block" });
    const page = await context.newPage();
    await page.addInitScript((value) => {
      localStorage.setItem("noyau:lang", "en"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
    }, theme);
    await page.goto("/?demo=1&view=todos&lang=en");
    await page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first().click();
    const bar = page.locator(".todos-hero .todo-command-bar");
    const buttons = bar.locator(".todo-view-switcher button");
    await expect(buttons).toHaveCount(VIEWS.length);
    for (const [index, name] of VIEWS.entries()) {
      const button = buttons.nth(index);
      await expect(button).toHaveAccessibleName(name);
      await button.tap();
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await expect(bar.locator('.todo-view-switcher [aria-pressed="true"]')).toHaveCount(1);
      const state = await bar.evaluate((root) => {
        const controls = [...root.querySelectorAll(".todo-missions-btn, .todo-view-switcher button, .todo-command-more > summary")];
        const boxes = controls.map((el) => el.getBoundingClientRect());
        const group = root.querySelector(".todo-view-switcher").getBoundingClientRect();
        const views = [...root.querySelectorAll(".todo-view-switcher button")];
        return {
          count: boxes.length,
          smallest: Math.min(...boxes.flatMap((box) => [box.width, box.height])),
          isInside: boxes.every((box) => box.left >= 0 && box.right <= innerWidth) && views.every((el) => { const box = el.getBoundingClientRect(); return box.left >= group.left && box.right <= group.right; }),
          isApart: boxes.every((box, i) => !i || box.left >= boxes[i - 1].right - 0.5),
          activeFill: getComputedStyle(views.find((el) => el.ariaPressed === "true")).backgroundColor,
          idleFill: getComputedStyle(views.find((el) => el.ariaPressed !== "true")).backgroundColor,
        };
      });
      expect(state.count).toBe(VIEWS.length + 2);
      expect(state.smallest).toBeGreaterThanOrEqual(TARGET_MIN_PX - 0.5);
      expect(state.isInside && state.isApart, JSON.stringify(state)).toBe(true);
      expect(state.activeFill).not.toBe(state.idleFill);
      if (name === "Timeline") {
        expect(await auditUi(page, { scope: ".todos-hero", touchMin: TARGET_MIN_PX })).toEqual([]);
        await page.screenshot({ path: info.outputPath("switcher.png") });
      }
    }
    await expect(bar.locator(".todo-command-more > summary")).toContainText("Options");
    await context.close();
  });
}

// Widths where the bar has the least room: below 1280 px only the active view keeps its label.
const TIGHT_BARS = [820, 1024, 1180, 1280].flatMap((width) => [false, true].map((isTouch) => ({ width, isTouch, lang: "fr" })));
for (const { width, isTouch, lang } of [...TIGHT_BARS, ...["es", "de"].map((lang) => ({ width: 820, isTouch: true, lang }))]) {
  test(`view switcher keeps one row at ${width} px${isTouch ? ", touch" : ""}, ${lang}`, async ({ browser }, info) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: isTouch, isMobile: isTouch, locale: lang, serviceWorkers: "block" });
    const page = await context.newPage();
    await page.goto(`/?demo=1&view=todos&lang=${lang}`);
    await page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first().click();
    const bar = page.locator(".todos-hero .todo-command-bar");
    const buttons = bar.locator(".todo-view-switcher button");
    for (let index = 0; index < VIEWS.length; index++) {
      await buttons.nth(index).click();
      await expect(buttons.nth(index).locator(".todo-view-label")).toBeVisible();
      const state = await bar.evaluate((root) => {
        const boxes = [...root.querySelectorAll(".todo-missions-btn, .todo-view-switcher button, .todo-command-more > summary")].map((el) => el.getBoundingClientRect());
        const middles = boxes.map((box) => box.top + box.height / 2);
        const page = root.closest(".todos-page").getBoundingClientRect();
        return { spread: Math.max(...middles) - Math.min(...middles), over: Math.max(...boxes.map((box) => box.right)) - page.right, narrowest: Math.min(...boxes.map((box) => box.width)) };
      });
      expect(state.spread, JSON.stringify(state)).toBeLessThanOrEqual(1);
      expect(state.over, JSON.stringify(state)).toBeLessThanOrEqual(0);
      expect(state.narrowest).toBeGreaterThanOrEqual(isTouch && width < 1280 ? TARGET_MIN_PX - 0.5 : 24);
    }
    await page.screenshot({ path: info.outputPath("bar.png") });
    await context.close();
  });
}

test("phone: a folder without a project keeps Share in Options, and the views at full size", async ({ browser }) => {
  test.setTimeout(90_000);
  const noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\n[ \"$1\" = --version ] && echo 2.1.0 && exit\nwhile read line; do :; done\n" });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    await noyau.api(context, "POST", "/api/todos/folders", { name: "Roadmap" });
    const page = await context.newPage();
    await page.goto(`${noyau.url}/?view=todos`);
    await page.locator(".todo-folder-card").filter({ hasText: "Roadmap" }).first().click();
    const bar = page.locator(".todos-hero .todo-command-bar");
    await expect(bar.locator(".todo-view-switcher button")).toHaveCount(VIEWS.length);
    await expect(bar.locator(".todo-share-btn")).toBeHidden();
    const widths = await bar.locator(".todo-view-switcher button").evaluateAll((list) => list.map((el) => el.getBoundingClientRect().width));
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(TARGET_MIN_PX - 0.5);
    await bar.locator(".todo-command-more > summary").tap();
    await bar.locator(".todo-command-phone").getByRole("button", { name: "Share" }).tap();
    await expect(page.getByRole("dialog")).toBeVisible();
  } finally {
    await context.close();
    await noyau.stop();
  }
});
