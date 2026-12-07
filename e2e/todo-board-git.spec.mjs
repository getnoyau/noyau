// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Kanban cards carry the agent and its live state, and git tracking: full detail for developers, plain words otherwise.
test.use({ serviceWorkers: "block" });
// Exceptions: the *N reference and the comment counter keep a 22 px pill, their hit area is 40 px (::before, todos-view.css).
const IGNORE = [".todo-ref-pill", ".todo-comments-trigger"];

async function open(browser, { width, theme = "noyau", persona = "developer", zone = null }) {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  await seedDemo(page, { theme, lang: "en" });
  await page.goto(`/?demo=1&view=todos&persona=${persona}`);
  await page.getByRole("button", { name: /^All tasks/ }).first().click();
  await page.locator(".todo-board-card").first().waitFor();
  if (phone && zone) await page.locator(".todo-mobile-zones button", { hasText: zone }).click();
  await waitForAnimations(page);
  return { context, page };
}

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`developer cards show branch, PR, size, CI and review at ${width} px, ${theme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width, theme, zone: "To review" });
    const card = page.locator(".todo-board-card", { hasText: "Check the Apple Pay flow" });
    await expect(card.locator(".task-agent-name")).toHaveText("One-tap checkout");
    await expect(card.locator(".task-agent-line")).toHaveAttribute("data-state", "working");
    await expect(card.locator(".task-git-branch")).toHaveText("ATL-12-apple-pay");
    await expect(card.locator(".task-git-pr")).toHaveText("#214");
    await expect(card.locator(".task-git-lines")).toHaveText("+412−37");
    await expect(card.locator(".task-git-ci")).toHaveText("6/6");
    await expect(card.locator(".task-git-review")).toHaveText("Review needed");
    const failing = page.locator(".todo-board-card", { hasText: "End-to-end tests for cancellation" });
    await expect(failing.locator(".task-git-ci")).toHaveClass(/tone-bad/);
    expect(await auditUi(page, { scope: ".todos-page", touchMin: width < 760 ? 40 : 24, ignore: IGNORE })).toEqual([]);
    await context.close();
  });
}

for (const [width, theme] of [[1280, "noyau"], [390, "light"]]) {
  test(`builder cards show plain progress without git jargon at ${width} px, ${theme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width, theme, persona: "builder", zone: "To review" });
    const card = page.locator(".todo-board-card", { hasText: "Check the Apple Pay flow" });
    await expect(card.locator(".task-git-stage")).toHaveText("Ready for review");
    await expect(page.locator(".todo-board-card", { hasText: "End-to-end tests for cancellation" }).locator(".task-git-stage")).toHaveText("Needs a fix");
    await expect(page.locator(".task-git-branch, .task-git-pr, .task-git-ci")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".todos-page", touchMin: width < 760 ? 40 : 24, ignore: IGNORE })).toEqual([]);
    await context.close();
  });
}

test("a merged task shows its merge commit in the Done column", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1280 });
  await page.locator(".todo-board").evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  const card = page.locator(".todo-board-card", { hasText: "Fix secondary button contrast" });
  await expect(card.locator(".task-git-pr")).toHaveClass(/pr-merged/);
  await expect(card.locator(".task-git-commit")).toHaveText("9f2c4e1");
  await context.close();
});
