// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { mockApi } from "./helpers/api-mock.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// The panel above a project manager's conversation, and how managers and mission agents tell apart wherever agents are listed.
test.use({ serviceWorkers: "block", locale: "en-US" });

const HOUR_MS = 3_600_000;
const SHOTS = process.env.MANAGER_SHOTS || "";
const FOCUS = "Look after this project on your own: find what is broken, contradictory or missed, and bring back only what is worth the founder's time.";
const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();
const project = { id: "atlas", name: "Atlas", rootPath: "/p/atlas", canEdit: true };
const MANAGER_ID = "noyau-manager";
const FINDINGS = ["The refund page promises 14 days, the policy says 30", "Three partner links are missing rel=\"sponsored\""];

const agent = (id, name, extra = {}) => ({ id, name, assistant: "claude", projectId: project.id, project: { id: project.id, name: project.name }, managed: true, canEdit: true, yolo: true, agentStatus: { state: "available", label: "Available" }, activityAt: iso(-HOUR_MS), createdAt: iso(-9 * HOUR_MS), ...extra });
const agents = [
  agent(MANAGER_ID, "Ada", { autonomous: { mission: true, isManager: true, paused: false, cycleRunning: false } }),
  agent("noyau-mission", "Backlinks", { autonomous: { mission: true, isManager: false, paused: false, cycleRunning: false } }),
  agent("noyau-plain", "Checkout"),
];

const okBudget = (percent) => ({ cap: 5, status: "ok", percent, resetsAt: iso(60 * HOUR_MS) });
const doneReview = { n: 3, startedAt: iso(-3 * HOUR_MS), finishedAt: iso(-2.9 * HOUR_MS), provider: "claude", tokens: 410_000, freshTokens: 40_000, messages: 12, percent: 0.4, summary: "### 1. …", findings: FINDINGS };
const quietReview = { ...doneReview, n: 2, startedAt: iso(-27 * HOUR_MS), finishedAt: iso(-26.9 * HOUR_MS), percent: 0.3, findings: [], summary: "Nothing to report." };

const autonomyView = ({ mission = {}, ...extra } = {}) => ({
  enabled: true, paused: false, level: "normal", appliedLevel: null, levelPending: false, checkMinutes: 0, watch: { projectIds: [], units: [] }, watching: { projects: 1, units: 0 },
  assistant: "claude", activeIncidents: 0, held: null, lastIncident: null, keepAliveExhausted: false, lastError: null, estimate: { status: "pending" }, allowedLevels: ["eco", "normal", "max"], restrictions: null,
  mission: {
    text: FOCUS, kind: "review", cadenceHours: 24, nextCycleAt: iso(5 * HOUR_MS + 60_000), lastCycleAt: doneReview.startedAt, cycleCount: 3, running: false, requested: false, held: null,
    budgetState: { status: "ok" }, budgets: { claude: okBudget(1.2), codex: { cap: 5, status: "unmeasurable", reason: "no-tokens" } }, watchIncidents: false, boardId: null,
    cycles: [doneReview, quietReview], forecast: { status: "ok", percent: 2.8, cap: 5, tokensPerCycle: 400_000, cyclesPerWeek: 7, margin: 1.2, yieldSource: "current", base: { kind: "agent", samples: 2 } }, ...mission,
  },
  ...extra,
});
// What the founder saw on 2026-12-17: due since yesterday, never ran, quota not read.
const stuckView = () => autonomyView({ mission: {
  nextCycleAt: iso(-25 * HOUR_MS), lastCycleAt: null, cycleCount: 0, cycles: [], held: { reason: "measure", since: iso(-25 * HOUR_MS) }, budgetState: { status: "unmeasurable", reason: "no-quota" },
  budgets: { claude: { cap: 5, status: "unmeasurable", reason: "no-quota" }, codex: okBudget(0) }, forecast: { status: "insufficient", reason: "no-quota", base: {} },
} });

const messages = [
  { id: "m1", direction: "in", kind: "founder", text: "Keep an eye on the partner pages.", at: iso(-30 * HOUR_MS) },
  { id: "m2", direction: "out", final: true, text: `### 1. ${FINDINGS[0]}\nsite/refund.html:12 against policy.md:4.\n\n### 2. ${FINDINGS[1]}\nsite/partners.html:40.`, at: iso(-2.8 * HOUR_MS) },
];

async function openManager(page, { view = autonomyView(), viewport = DESKTOP_VIEWPORT, theme = "noyau", path = `/?session=${MANAGER_ID}` } = {}) {
  const state = { autonomy: view, changes: [] };
  await page.setViewportSize(viewport);
  await seedStorage(page, { lang: "en", theme });
  await mockApi(page, {
    profile: { id: "owner", name: "Alex", theme, primary: true, hasPassword: true },
    sessions: agents, projects: [project], assistants: { claude: true, codex: true },
    respond: (url, route) => {
      const method = route.request().method();
      if (url === "/api/config") return { setupCompleted: true };
      if (url === "/api/inbox") return { items: [] };
      if (url === "/api/todos") return { todos: [], folders: [], columns: [] };
      if (url === "/api/modules") return { modules: [], proposals: [] };
      if (url.endsWith("/conversation")) return { available: true, messages, total: messages.length, contextEvents: [], autonomy: url.includes(MANAGER_ID) ? state.autonomy : null };
      if (url.endsWith("/autonomy/cycle")) state.autonomy = { ...state.autonomy, mission: { ...state.autonomy.mission, requested: true } };
      else if (url.endsWith("/autonomy") && method === "PATCH") {
        const change = route.request().postDataJSON();
        state.changes.push(change);
        state.autonomy = { ...state.autonomy, ...(change.level ? { level: change.level } : {}), ...(change.paused === undefined ? {} : { paused: change.paused }), mission: { ...state.autonomy.mission, ...change.mission } };
      } else return undefined;
      return { autonomy: state.autonomy };
    },
  });
  await page.goto(path);
  return state;
}
const shot = (page, name) => page.screenshot({ path: shotPath(`${name}.png`, SHOTS) });
const panelOf = (page) => page.getByRole("region", { name: "Project manager" });

for (const theme of ["noyau", "light"]) for (const [device, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  const audit = (page) => auditUi(page, { scope: ".nymg-panel", touchMin: device === "phone" ? 40 : 28 });

  test(`the panel reads at a glance on ${device}, ${theme} theme`, async ({ page }) => {
    await openManager(page, { viewport, theme });
    const panel = panelOf(page);
    await expect(panel.getByRole("status")).toHaveText("Next review in 5 hours");
    await expect(panel.getByText("Atlas project manager")).toBeVisible();
    await waitForAnimations(page);
    expect(await audit(page)).toEqual([]);
    await shot(page, `closed-${device}-${theme}`);

    await panel.getByTitle("Show settings and last review").click();
    await expect(panel.getByRole("listitem").filter({ hasText: FINDINGS[0] })).toBeVisible();
    await expect(panel.getByRole("group", { name: "This week's budget" })).toContainText("1.2% of 5%");
    await expect(page.getByText(/Look after this project/)).toHaveCount(0);
    await waitForAnimations(page);
    expect(await audit(page)).toEqual([]);
    await shot(page, `ready-${device}-${theme}`);
  });

  test(`a review that could not start never shows a past date on ${device}, ${theme} theme`, async ({ page }) => {
    await openManager(page, { view: stuckView(), viewport, theme });
    const panel = panelOf(page);
    await expect(panel.getByRole("status")).toHaveText("Due, no usage reading yet");
    await panel.getByTitle("Show settings and last review").click();
    await expect(panel.getByText("No review yet.")).toBeVisible();
    await expect(panel.getByTitle("Not measured: weekly quota not read").last()).toHaveText(/Claude\s*—/);
    await waitForAnimations(page);
    expect(await audit(page)).toEqual([]);
    await shot(page, `stuck-${device}-${theme}`);
  });

  test(`a manager is told apart from a mission agent on ${device}, ${theme} theme`, async ({ page }) => {
    await openManager(page, { viewport, theme });
    const header = page.locator(".terminal-identity");
    await expect(header.locator(".autonomous-badge.manager")).toHaveText("Manager");
    const chips = page.getByRole("navigation", { name: "Project agents" });
    await expect(chips.getByRole("button", { name: /Ada/ }).getByRole("img", { name: "Project manager" })).toBeVisible();
    await expect(chips.getByRole("button", { name: /Backlinks/ }).getByRole("img", { name: "Autonomous agent: mission running" })).toBeVisible();
    await expect(chips.getByRole("button", { name: /Checkout/ }).locator(".autonomous-badge")).toHaveCount(0);
    if (device === "desktop") {
      const row = page.locator(`.ny-thread-row[data-thread-id="${MANAGER_ID}"]`);
      await expect(row.getByRole("img", { name: "Project manager" })).toBeVisible();
      expect(await auditUi(page, { scope: ".ny-agent-nav" })).toEqual([]);
    }
    await page.goto("/");
    await expect(page.locator(".agent-icon-autonomous.manager").first()).toBeVisible();
    await waitForAnimations(page);
    // The badge sits on the corner of the icon here too, where the conversation's stylesheet is not loaded.
    await expect(page.locator(".agent-icon-autonomous .autonomous-badge").first()).toHaveCSS("position", "absolute");
    if (device === "desktop") expect(new Set(await page.locator(".agent-card-open .agent-icon").evaluateAll((icons) => icons.map((icon) => icon.offsetWidth)))).toEqual(new Set([32]));
    await shot(page, `home-${device}-${theme}`);
  });
}

for (const [device, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`manager and mission cards line up with the others in the project overview on ${device}`, async ({ page }) => {
    await openManager(page, { viewport, path: "/?view=projects" });
    await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click();
    const cards = page.locator(".pw-overview-agents button");
    await expect(cards).toHaveCount(3);
    const layout = await cards.evaluateAll((items) => items.map((card) => {
      const box = (selector) => card.querySelector(selector).getBoundingClientRect();
      const [icon, name, state] = [box(".agent-icon"), box(".pw-agent-name"), box("small")];
      const badge = card.querySelector(".autonomous-badge")?.getBoundingClientRect();
      return { nameGap: Math.round(name.left - icon.right), isStateUnderName: state.top >= name.bottom - 1 && Math.abs(state.left - name.left) <= 1, isBadgeOnIcon: !badge || (badge.left < icon.right && badge.top < icon.bottom) };
    }));
    expect(new Set(layout.map((card) => card.nameGap)).size).toBe(1);
    expect(layout.every((card) => card.isStateUnderName && card.isBadgeOnIcon), JSON.stringify(layout)).toBe(true);
    // Alone on its line, the dot always comes with its word.
    await expect(cards.filter({ hasText: "Checkout" }).locator("small")).toContainText("Available");
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".pw-overview" })).toEqual([]);
    await shot(page, `overview-${device}`);
  });
}

test("settings, pause and an immediate review are sent to the agent", async ({ page }) => {
  const state = await openManager(page);
  const panel = panelOf(page);
  await panel.getByTitle("Show settings and last review").click();
  await panel.getByRole("button", { name: /Intelligence/ }).click();
  await waitForAnimations(page);
  await shot(page, "level-menu-desktop-noyau");
  await page.getByRole("option", { name: "Economy · Haiku" }).click();
  await expect(panel.getByRole("button", { name: /Intelligence/ })).toContainText("Economy · Haiku");
  await panel.getByRole("button", { name: /Reviews/ }).click();
  await page.getByRole("option", { name: "Every week" }).click();
  await expect(panel.getByRole("button", { name: /Reviews/ })).toContainText("Every week");
  await panel.getByRole("button", { name: "Pause" }).click();
  await expect(panel.getByRole("status")).toHaveText("Paused");
  await expect(panel.getByRole("button", { name: "Review now" })).toBeDisabled();
  await panel.getByRole("button", { name: "Resume" }).click();
  await panel.getByRole("button", { name: "Review now" }).click();
  await expect(panel.getByRole("status")).toHaveText("Review starting soon");
  expect(state.changes).toEqual([{ level: "eco" }, { mission: { cadenceHours: 168 } }, { paused: true }, { paused: false }]);
});

test("the last review's findings lead to their message", async ({ page }) => {
  await openManager(page);
  const panel = panelOf(page);
  await panel.getByTitle("Show settings and last review").click();
  await panel.getByRole("button", { name: "Show in conversation" }).click();
  await expect(page.locator("article[data-chat-id].highlight-targeted")).toContainText(FINDINGS[0]);
});

test("a used-up budget says when it resets", async ({ page }) => {
  const capped = { ...okBudget(5.4), resetsAt: iso(48 * HOUR_MS + 60_000) };
  await openManager(page, { view: autonomyView({ mission: { budgets: { claude: capped }, budgetState: { status: "capped", resetsAt: capped.resetsAt } } }) });
  const panel = panelOf(page);
  await expect(panel.getByRole("status")).toHaveText("Budget used up, resets in 2 days");
  await expect(panel.getByRole("button", { name: "Review now" })).toBeDisabled();
  await shot(page, "capped-desktop-noyau");
});
