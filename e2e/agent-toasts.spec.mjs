// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

const SHOTS = ".data/e2e-results/agent-toasts";
const settled = (locator) => locator.evaluateAll((nodes) => Promise.all(nodes.flatMap((node) => node.getAnimations().filter((animation) => animation.effect?.target === node).map((animation) => animation.finished))));
const card = (page, event) => page.locator(`.nyx-card[data-event="${event}"]`);
// One feed read at a time: each event waits for its toast before the next one.
const fire = async (page, ...names) => { for (const name of names) { const before = await page.locator(".nyx-card").count(); await page.evaluate((fn) => window[fn](), name); await expect.poll(() => page.locator(".nyx-card, .nyx-earlier li").count()).toBeGreaterThan(before); } };
const calls = (page, suffix) => page.evaluate((end) => window.apiCalls.filter((call) => call.url.split("?")[0].endsWith(end)), suffix);

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { lang: "en" });
  await page.setViewportSize(DESKTOP_VIEWPORT);
});

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`done, approval and quota toasts pass the audit at ${width} px (${theme})`, async ({ page }) => {
    await page.setViewportSize(width === 390 ? PHONE_VIEWPORT : DESKTOP_VIEWPORT);
    await page.goto(`/e2e/agent-toasts.html?theme=${theme}`);
    await page.waitForTimeout(150);
    await fire(page, "fireDone", "fireApproval", "fireLimited");
    await expect(page.locator(".nyx-stack")).toHaveCount(3);
    await expect(card(page, "approval").getByRole("button", { name: "Approve" })).toBeVisible();
    await expect(card(page, "done").locator(".nyx-facts")).toContainText("feat/paid-in-one-tap");
    await settled(page.locator(".nyx-stack"));
    expect(await auditUi(page, { scope: ".nyx-region" })).toEqual([]);
    await page.screenshot({ path: `${SHOTS}-${width}-${theme}.png` });
  });
}

test("a finished agent shows its excerpt, turn facts and the right actions", async ({ page }) => {
  await page.goto("/e2e/agent-toasts.html");
  await page.waitForTimeout(150);
  await page.evaluate(() => window.fireDone());
  const done = card(page, "done");
  await expect(done).toHaveAttribute("role", "status");
  await expect(done.locator(".nyx-name")).toHaveText("atlas.coder");
  await expect(done.locator(".nyx-project")).toHaveText("Atlas Web");
  await expect(done.locator(".nyx-label")).toHaveText("Done");
  await expect(done.locator(".nyx-excerpt")).toContainText("Paid in one tap is live");
  const facts = done.locator(".nyx-facts");
  await expect(facts).toContainText("4m");
  await expect(facts).toContainText("3 files");
  await expect(facts).toContainText("+128");
  await expect(facts).toContainText("48 tests passed");
  await done.getByRole("button", { name: "Open" }).click();
  await expect(done).toHaveCount(0);
  expect(await page.evaluate(() => window.opened)).toEqual(["s-atlas"]);
  expect((await calls(page, "/feed/read")).length).toBe(1);
});

test("approve answers the permission menu in place", async ({ page }) => {
  await page.goto("/e2e/agent-toasts.html");
  await page.waitForTimeout(150);
  await page.evaluate(() => window.fireApproval());
  const approval = card(page, "approval");
  await expect(approval).toHaveAttribute("role", "alert");
  await expect(approval.locator(".nyx-label")).toHaveText("Needs approval");
  await approval.getByRole("button", { name: "Approve" }).click();
  await expect(approval.locator(".nyx-sent")).toBeVisible();
  const [answer] = await calls(page, "/prompt-answer");
  expect(answer.body).toMatchObject({ fingerprint: "fp-1", option: 1 });
  await expect(approval).toHaveCount(0);
});

test("reply inline sends to the agent; hover holds the countdown", async ({ page }) => {
  await page.goto("/e2e/agent-toasts.html");
  await page.waitForTimeout(150);
  await page.evaluate(() => window.fireQuestion());
  const question = card(page, "question");
  await question.hover();
  const state = () => question.locator(".nyx-countdown circle").evaluate((node) => getComputedStyle(node).animationPlayState);
  expect(await state()).toBe("paused");
  await question.getByRole("button", { name: "Reply" }).click();
  const input = question.getByRole("textbox", { name: /Reply to/ });
  await expect(input).toBeFocused();
  await input.fill("Keep it for the blog post.");
  await page.mouse.move(0, 0);
  expect(await state()).toBe("paused");
  await input.press("Enter");
  await expect(question.locator(".nyx-sent")).toBeVisible();
  const [sent] = await calls(page, "/s-orbit/message");
  expect(sent.body.text).toBe("Keep it for the blog post.");
});

test("toasts of one agent stack, expand, snooze and dismiss with Escape", async ({ page }) => {
  await page.clock.install();
  await page.goto("/e2e/agent-toasts.html");
  await page.clock.runFor(200);
  await page.evaluate(() => window.fireQuestion());
  await page.clock.runFor(1000);
  await page.evaluate(() => window.fireApproval());
  await expect(page.locator(".nyx-stack")).toHaveCount(1);
  const stack = page.locator(".nyx-stack");
  await expect(stack).toHaveClass(/has-stack/);
  await stack.getByRole("button", { name: "+1 earlier" }).click();
  await expect(stack.locator(".nyx-earlier li")).toHaveCount(1);
  await stack.getByRole("button", { name: "Remind me in 10 min" }).click();
  await expect(stack).toHaveCount(0);
  await page.clock.runFor(10 * 60_000 + 500);
  await expect(page.locator(".nyx-again")).toHaveText("Reminder");
  await page.locator(".nyx-card").getByRole("button", { name: "Open" }).focus();
  await page.keyboard.press("Escape");
  await expect(page.locator(".nyx-card")).toHaveCount(0);
});

test("plain-language labels and no git jargon for non-developer profiles", async ({ page }) => {
  await page.goto("/e2e/agent-toasts.html?persona=builder");
  await page.waitForTimeout(150);
  await fire(page, "fireDone", "fireApproval");
  await expect(card(page, "done").locator(".nyx-label")).toHaveText("Finished");
  await expect(card(page, "approval").locator(".nyx-label")).toHaveText("Needs your OK");
  const facts = card(page, "done").locator(".nyx-facts");
  await expect(facts).toContainText("3 files updated");
  await expect(facts).toContainText("Checks passed");
  await expect(facts).not.toContainText("feat/");
  await expect(facts).not.toContainText("+128");
});

test("phone: toasts drop from the top with 40 px targets", async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  await page.goto("/e2e/agent-toasts.html");
  await page.waitForTimeout(150);
  await page.evaluate(() => window.fireDone());
  const done = card(page, "done");
  await settled(page.locator(".nyx-stack"));
  const box = await done.boundingBox();
  expect(box.y).toBeLessThan(24);
  for (const name of ["Open", "Reply", "Dismiss"]) expect((await done.getByRole("button", { name }).boundingBox()).height).toBeGreaterThanOrEqual(40);
});
