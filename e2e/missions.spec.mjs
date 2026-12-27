// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Missions: one card per agent job with origin, progress, git, last output and timeline; reachable from the board and home.
test.use({ serviceWorkers: "block" });

async function open(browser, { width, theme = "noyau", persona = "developer", view = "missions" }) {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  await seedDemo(page, { theme, lang: "en" });
  await page.goto(`/?demo=1&view=${view}&tab=agents&persona=${persona}`);
  return { context, page };
}

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`missions list agent jobs with progress, git and last output at ${width} px, ${theme}`, async ({ browser }) => {
    const { context, page } = await open(browser, { width, theme });
    const card = page.locator(".mission-card", { hasText: "End-to-end tests for cancellation" });
    await expect(card).toHaveAttribute("data-status", "needs-you");
    await expect(card.locator(".mission-origin")).toHaveText("From a task");
    await expect(card.locator(".mission-progress-bar i.on")).toHaveCount(3);
    await expect(card.locator(".task-git-pr")).toHaveText("#219");
    await expect(card.locator(".mission-output p")).toHaveText("Should a late cancellation refund the service fee?");
    await expect(card.getByRole("button", { name: "Reply" })).toBeVisible();
    await expect(page.locator(".mission-card").first()).toHaveAttribute("data-status", "needs-you");
    await card.locator(".mission-timeline summary").click();
    await expect(card.locator(".mission-timeline li").first()).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".missions-page", touchMin: width < 760 ? 40 : 24 })).toEqual([]);
    await context.close();
  });
}

test("builder profile reads plain progress and plain history", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 390, theme: "light", persona: "builder" });
  const card = page.locator(".mission-card", { hasText: "Check the Apple Pay flow" });
  await expect(card.locator(".task-git-stage")).toHaveText("Ready for review");
  await expect(page.locator(".missions-page .task-git-branch, .missions-page .task-git-pr")).toHaveCount(0);
  await card.locator(".mission-timeline summary").click();
  await expect(card.locator(".mission-timeline")).not.toContainText("PR #");
  expect(await auditUi(page, { scope: ".missions-page", touchMin: 40 })).toEqual([]);
  await context.close();
});

test("filters count missions and the attention tab keeps only those that need the founder", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1280 });
  await page.locator(".mission-card").first().waitFor();
  const tab = page.getByRole("tab", { name: /Need you/ });
  const count = Number(await tab.locator("b").textContent());
  await tab.click();
  await expect(page.locator(".mission-card")).toHaveCount(count);
  for (const status of await page.locator(".mission-card").evaluateAll((cards) => cards.map((el) => el.dataset.status))) expect(["needs-you", "blocked", "review"]).toContain(status);
  await context.close();
});

test("missions open from the task board and from home", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1280, view: "todos" });
  await page.locator(".todo-missions-btn").first().click();
  await expect(page.locator(".missions-page")).toBeVisible();
  await page.goto("/?demo=1");
  await page.locator(".agents-missions-link").click();
  await expect(page.locator(".missions-page")).toBeVisible();
  await context.close();
  const phone = await open(browser, { width: 390, view: "dashboard" });
  await phone.page.locator(".ny-home-section-actions").getByRole("button", { name: "Missions" }).click();
  await expect(phone.page.locator(".missions-page")).toBeVisible();
  await phone.context.close();
});

test("the review badge is styled without the Tasks stylesheet", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  await page.route(/todos-view\.css/, (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
  await seedDemo(page, { theme: "noyau", lang: "en" });
  await page.goto("/?demo=1&view=missions&tab=agents&persona=developer");
  const badge = page.getByTestId("task-review-pill").first();
  await expect(badge).toHaveCSS("height", "22px");
  await expect(badge).toHaveCSS("font-size", "10px");
  await context.close();
});

test("builder profile reads proofs without commands or commits", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  await seedDemo(page, { theme: "light", lang: "en" });
  await page.goto("/?demo=1&view=missions&persona=builder");
  const row = page.locator('.mission-entry[data-board="one-tap"]');
  await row.locator(".mission-entry-head").click();
  await expect(row.locator(".nyms-proofs").first()).toContainText("Tested");
  await expect(row.locator(".nyms-proofs code")).toHaveCount(0);
  await waitForAnimations(page);
  expect(await auditUi(page, { scope: ".missions-page", touchMin: 40 })).toEqual([]);
  await context.close();
});
