// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Every mission board on one page, on a real server: an agent with three of them, and one whose agent is gone.
test.use({ serviceWorkers: "block" });

let noyau;
let agentId;
let projects;

test.beforeAll(async ({ browser }) => {
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec sleep 600\n" });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  const project = async (name) => {
    const created = await noyau.api(context, "POST", "/api/projects", { name, rootPath: noyau.directory });
    return (created.project || created).id;
  };
  projects = { atlas: await project("Atlas"), orbit: await project("Orbit") };
  agentId = await noyau.createSession(context, "Nova", projects.atlas);
  const step = (projectId, board, feature, body) => noyau.api(context, "PUT", `/api/projects/${projectId}/tracking/${board}/features`, { feature, agentId, agentName: "Nova", ...body });
  await step(projects.atlas, "checkout", "Pay by card", { status: "done", test: "npm test payment", commit: "4f2a91c0ab" });
  await step(projects.atlas, "checkout", "Refunds", { status: "blocked", question: "Should a late cancellation refund the service fee as well as the price of the booking?", choices: ["Yes, refund both", "No, keep the fee"] });
  await step(projects.atlas, "search", "Index the catalogue", { status: "inProgress" });
  await step(projects.atlas, "search", "Rank the results", { status: "blocked" });
  await step(projects.atlas, "emails", "Send the receipts", { status: "done", commit: "abcdef1234" });
  await step(projects.orbit, "cleanup", "Remove the old sign-up form and every link that still leads to it", { status: "inProgress", agentId: "departed", agentName: "Vega" });
  await context.close();
});

test.afterAll(async () => { await noyau?.stop(); });

async function open(browser, width, theme) {
  const phone = width < 760;
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1 });
  await noyau.login(context);
  await context.addInitScript((value) => { localStorage.setItem("noyau:lang", "en"); localStorage.setItem("noyau:theme", value); }, theme);
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=missions`);
  return { context, page };
}

const row = (page, board) => page.locator(`.mission-entry[data-board="${board}"]`);
const shot = (page, name) => page.screenshot({ path: shotPath(`${name}.png`, process.env.NOYAU_SHOTS_DIR), fullPage: true });
const audit = (page, width) => auditUi(page, { scope: ".missions-page", touchMin: width < 760 ? 40 : 24 });

for (const [width, theme] of [[1280, "noyau"], [390, "light"]]) {
  test(`every board is listed, its questions first and its steps one click away (${width}px)`, async ({ browser }) => {
    const { context, page } = await open(browser, width, theme);
    await expect(page.locator('[data-group="questions"] .mission-entry')).toHaveCount(1);
    await expect(page.locator('[data-group="running"] .mission-entry')).toHaveCount(2);
    await expect(page.locator('[data-group="finished"] > summary')).toContainText("1");
    await expect(row(page, "emails")).toBeHidden();
    await expect(row(page, "checkout").getByTestId("mission-answer-card")).toBeVisible();
    await expect(row(page, "cleanup").getByTestId("mission-activity")).toHaveText("No agent is running for this mission");
    await expect(row(page, "cleanup")).toContainText("Orbit");
    await expect(row(page, "search").locator(".mission-feature")).toContainText(["Rank the results"]);
    await expect(row(page, "search").getByTestId("mission-feature-state")).toHaveText("Blocked");
    // One column: the current step sits under the bar, and an asked step is named once.
    const under = async (board, above, below) => (await row(page, board).locator(below).boundingBox()).y >= (await row(page, board).locator(above).boundingBox()).y + 1;
    expect(await under("search", ".nyms-bar", ".mission-entry-now")).toBe(true);
    await expect(row(page, "checkout").getByText("Refunds", { exact: true })).toHaveCount(1);
    await waitForAnimations(page);
    expect(await audit(page, width)).toEqual([]);
    await shot(page, `missions-list-${width}`);

    await row(page, "search").locator(".mission-entry-head").click();
    await expect(row(page, "search").locator(".nyms-step")).toHaveCount(2);
    await expect(row(page, "search").getByRole("button", { name: "Open conversation" })).toBeVisible();
    await page.locator('[data-group="finished"] > summary').click();
    await row(page, "emails").locator(".mission-entry-head").click();
    await expect(row(page, "emails").locator(".nyms-proof")).toContainText(/Commit|Saved/);
    await waitForAnimations(page);
    expect(await audit(page, width)).toEqual([]);
    await shot(page, `missions-open-${width}`);

    await page.getByRole("radio", { name: "Agents" }).click();
    // The agent is not busy: its card is under "All", as before.
    await page.getByRole("tab", { name: /All/ }).click();
    await expect(page.locator(".mission-card", { hasText: "Nova" })).toBeVisible();
    await expect(page.getByTestId("mission-answer-card")).toHaveCount(0);
    await waitForAnimations(page);
    expect(await audit(page, width)).toEqual([]);
    await shot(page, `missions-agents-${width}`);
    await page.locator(".mission-card", { hasText: "Nova" }).getByTestId("mission-board-progress").click();
    await expect(row(page, "search").locator(".mission-entry-head")).toHaveAttribute("aria-expanded", "true");
    await context.close();
  });
}

for (const width of [390, 1280, 2560]) {
  test(`the head and the list share their edges (${width}px)`, async ({ browser }) => {
    const { context, page } = await open(browser, width, "noyau");
    await expect(page.locator(".mission-entry").first()).toBeVisible();
    await waitForAnimations(page);
    const box = (selector) => page.locator(selector).first().evaluate((element) => { const { left, right } = element.getBoundingClientRect(); return { left: Math.round(left), right: Math.round(right) }; });
    const card = await box(".mission-entry");
    const button = await box(".content > .ny-page-head button");
    expect.soft((await box(".content > .ny-page-head .nyp-page-title p")).left, "subtitle").toBe(card.left);
    expect.soft((await box(".missions-bar")).left, "tabs").toBe(card.left);
    if (width < 760) expect.soft(button.left, "Task board").toBe(card.left);
    else {
      expect.soft((await box(".content > .ny-page-head h1")).left, "title").toBe(card.left);
      expect.soft(button.right, "Task board").toBe(card.right);
    }
    await shot(page, `missions-aligned-${width}`);
    await context.close();
  });
}

test("the menu reaches the page and counts the questions, until they are answered", async ({ browser }) => {
  const phone = await open(browser, 390, "noyau");
  await phone.page.goto(noyau.url);
  await phone.page.locator('[data-tab="space"]').click();
  const tile = phone.page.locator('.ny-space-tile[data-tile="missions"]');
  await expect(tile.locator("em")).toHaveText("1");
  await tile.click({ button: "right" });
  await expect(phone.page.locator('[data-tab="pin-missions"] .ny-pill-dot')).toBeVisible();
  await shot(phone.page, "missions-phone-menu");
  await phone.page.locator('[data-tab="pin-missions"]').click();
  await expect(phone.page.locator(".missions-page")).toBeVisible();
  await phone.context.close();

  const desktop = await open(browser, 1280, "light");
  await desktop.page.goto(noyau.url);
  await expect(desktop.page.getByTestId("nav-missions-badge")).toHaveText("1");
  await desktop.page.locator('[data-nav-id="missions"]').click();
  await shot(desktop.page, "missions-menu-1280");
  await desktop.page.getByRole("button", { name: "Yes, refund both" }).click();
  await expect(desktop.page.getByTestId("mission-answer-card")).toHaveCount(0);
  await expect(desktop.page.getByTestId("nav-missions-badge")).toHaveCount(0);
  await expect(desktop.page.locator('[data-group="questions"]')).toHaveCount(0);
  await desktop.context.close();
});
