// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { test, expect } from "@playwright/test";
import { missionSteps, summarizeSteps } from "../packages/shared/mission-steps.js";
import { routeSidebarFixture, sidebarFixture } from "./helpers/sidebar-fixture.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { auditUi } from "./ui-audit.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const SHOTS = process.env.MISSION_CAPTURE;
const AGENT = "Landing page";
const OTHER = "Facturation Stripe";
const feature = (id, title, status, proof = {}, note = "") => ({ id, title, status, proof, note });

function missionBoard() {
  return {
    id: "landing", title: "Mission · New landing page", objective: "Ship the new landing page before launch.", agentName: AGENT, updatedAt: new Date().toISOString(), kpis: [], items: [], reports: [],
    features: [
      feature("f1", "Hero section with the new headline", "done", { test: "e2e/landing-hero.spec.mjs", commit: "4f9c2a1e7b" }),
      feature("f2", "Pricing table on three plans", "done", { commit: "b81d03c9aa" }),
      feature("f3", "Customer quotes", "done", { test: "e2e/landing-quotes.spec.mjs" }),
      feature("f4", "Signup form connected to the API", "inProgress"),
      feature("f5", "Legal pages", "blocked", {}, "Needs the company address"),
      feature("f6", "Phone layout", "planned"),
      feature("f7", "Search engine metadata", "planned"),
      feature("f8", "Launch redirect from the old page", "planned"),
    ],
  };
}

async function open(page, { width = 1280, theme = "noyau", agent = AGENT } = {}) {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await page.addInitScript((value) => { localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:lang", "en"); }, theme);
  const data = sidebarFixture(Date.now(), { theme });
  const session = data.sessions.find((item) => item.name === AGENT);
  const board = { ...missionBoard(), agentId: session.id };
  const publish = () => { board.updatedAt = new Date().toISOString(); session.mission = { projectId: session.projectId, boardId: board.id, title: board.title, updatedAt: board.updatedAt, ...summarizeSteps(missionSteps(board)) }; };
  publish();
  await routeSidebarFixture(page, data);
  await page.route(`**/api/projects/${session.projectId}/tracking/landing`, (route) => route.fulfill({ json: board }));
  const target = data.sessions.find((item) => item.name === agent);
  await page.goto(`/?session=${target.id}`);
  await expect(page.locator(".agent-conversation")).toBeVisible();
  return { board, publish, session };
}

const strip = (page) => page.getByTestId("mission-strip");
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `mission-progress-${name}.png`) }); };

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`the conversation shows the mission, its count and its current step (${width}px, ${theme})`, async ({ page }) => {
    await open(page, { width, theme });
    await expect(strip(page).locator(".nyms-title")).toHaveText("Mission · New landing page");
    await expect(strip(page).locator(".nyms-count")).toHaveText("3/8 steps");
    await expect(strip(page).locator(".nyms-current")).toHaveText("Signup form connected to the API");
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nyms-strip" })).toEqual([]);
    await shot(page, `strip-${width}-${theme}`);

    await strip(page).getByRole("button", { name: /3\/8 steps/ }).click();
    const panel = strip(page).getByRole("region");
    await expect(panel.locator(".nyms-step")).toHaveCount(8);
    await expect(panel.locator(".nyms-step.is-blocked")).toContainText("Needs the company address");
    await expect(panel.locator(".nyms-step").first()).toContainText("e2e/landing-hero.spec.mjs");
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nyms-strip" })).toEqual([]);
    await shot(page, `steps-${width}-${theme}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await panel.getByRole("button", { name: "Open mission board" }).click();
    const board = page.getByRole("dialog", { name: "Mission · New landing page" });
    await expect(board).toContainText("Ship the new landing page before launch.");
    await page.keyboard.press("Escape");
    await expect(board).toHaveCount(0);
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });
}

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`agent lists and mission cards show the same progress (${width}px, ${theme})`, async ({ page }) => {
    await open(page, { width, theme });
    const phone = width < 760;
    if (phone) await page.evaluate(() => window.dispatchEvent(new Event("noyau:choose-agent")));
    const row = page.locator(`${phone ? ".ny-m-thread" : ".ny-agent-nav [data-thread-id] .ny-thread"}`).filter({ hasText: AGENT }).first();
    await expect(row.getByTestId("mission-bar")).toContainText("Mission · New landing page · 3/8");
    // The bar stays inside its row, whatever the row's height.
    const [rowBox, barBox] = [await row.boundingBox(), await row.locator(".nyms-bar").boundingBox()];
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(rowBox.y + rowBox.height);
    if (!phone) await expect(row).toHaveAttribute("title", /Mission · New landing page · 3\/8$/);
    // Only this agent has a bar; the phone lists it twice, under Recent and under its project.
    const withBar = page.locator(phone ? ".ny-m-thread" : ".ny-agent-nav .ny-thread").filter({ has: page.getByTestId("mission-bar") });
    await expect(withBar).toHaveText(Array(phone ? 2 : 1).fill(new RegExp(AGENT)));
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: phone ? ".ny-m-thread" : ".ny-agent-nav" })).toEqual([]);
    await shot(page, `list-${width}-${theme}`);

    await page.goto("/?view=missions&tab=agents");
    const card = page.locator(".mission-card").filter({ has: page.getByTestId("mission-board-progress") });
    await expect(card).toHaveCount(1);
    await expect(card.getByTestId("mission-board-progress")).toContainText("3/8 steps");
    await expect(card.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "3");
    await card.scrollIntoViewIfNeeded();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".missions-page", touchMin: phone ? 40 : 24 })).toEqual([]);
    await shot(page, `cards-${width}-${theme}`);
    await card.getByRole("button", { name: AGENT }).click();
    await expect(strip(page)).toBeVisible();
    await page.goto("/?view=missions&tab=agents");
    await card.locator(".mission-avatar").click();
    await expect(strip(page)).toBeVisible();
  });
}

test("an agent without a mission has no strip", async ({ page }) => {
  await open(page, { agent: OTHER });
  await expect(strip(page)).toHaveCount(0);
});

test("the count and the open step list follow the board", async ({ page }) => {
  const { board, publish } = await open(page);
  await strip(page).getByRole("button").first().click();
  await expect(strip(page).locator(".nyms-step.is-done")).toHaveCount(3);
  board.features[3].status = "done";
  board.features[5].status = "inProgress";
  publish();
  await expect(strip(page).locator(".nyms-count")).toHaveText("4/8 steps", { timeout: 15_000 });
  await expect(strip(page).locator(".nyms-current")).toHaveText("Phone layout");
  await expect(strip(page).locator(".nyms-step.is-done")).toHaveCount(4);
});

for (const [width, theme] of [[1280, "noyau"], [390, "light"]]) {
  test(`a finished mission can be closed, an unfinished one cannot (${width}px, ${theme})`, async ({ page }) => {
    const { board, publish, session } = await open(page, { width, theme });
    const close = strip(page).getByRole("button", { name: "Close Mission · New landing page" });
    await expect(strip(page)).toBeVisible();
    await expect(close).toHaveCount(0);
    board.features.forEach((item) => { item.status = "done"; });
    publish();
    await expect(strip(page).locator(".nyms-current")).toHaveText("All steps done", { timeout: 15_000 });
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nyms-strip" })).toEqual([]);
    await shot(page, `finished-${width}-${theme}`);

    let isRefused = true;
    let calls = 0;
    await page.route(`**/api/projects/${session.projectId}/tracking/landing/dismiss`, (route) => {
      calls += 1;
      if (isRefused) return route.fulfill({ status: 500, json: { error: "Could not save." } });
      session.mission = null;
      return route.fulfill({ json: board });
    });
    await close.click();
    await expect(page.getByText("Could not save.")).toBeVisible();
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await expect(strip(page)).toBeVisible();

    isRefused = false;
    await close.click();
    await expect(strip(page)).toHaveCount(0);
    expect(calls).toBe(2);
  });
}
