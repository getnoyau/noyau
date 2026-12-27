// SPDX-License-Identifier: AGPL-3.0-only
// An old reading is read again without a click, and the model an agent really runs.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { mockApi } from "./helpers/api-mock.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

test.use({ serviceWorkers: "block" });

const SHOTS = ".data/e2e-results/quota-and-model";
const HOUR = 3_600_000;
const AGENT = { id: "noyau-agent-source", agentId: "noyau-agent-source", name: "Invented agent", assistant: "claude", managed: true, canEdit: true, profileId: "owner", claudeAccountId: null, agentStatus: { state: "available" } };

function accounts(now, { read = false, failed = false } = {}) {
  const checkedAt = new Date(now).toISOString();
  const base = { connected: true, identityKnown: true, duplicateOf: null, checkedAt };
  const reading = (ageMs, fiveHour, sevenDay) => ({ source: "statusline-live", updatedAt: new Date(now - ageMs).toISOString(), fiveHour, sevenDay });
  const window = (remainingPercent) => ({ remainingPercent, resetsAt: new Date(now + 40 * HOUR).toISOString() });
  return [
    { ...base, id: "first", name: "First", quota: reading(0, window(81), window(89)) },
    read ? { ...base, id: "second", name: "Second", quota: reading(0, window(96), window(34)) }
      : { ...base, id: "second", name: "Second", ...(failed ? { readFailed: true } : { reading: true }), quota: reading(8 * HOUR, { remainingPercent: 100, resetsAt: null, renewed: true }, window(37)) },
  ];
}

const MODELS = [{ id: "claude-opus-5-6", family: "opus", label: "Opus 5.6", efforts: ["low", "high"], defaultEffort: "high" }, { id: "claude-sonnet-5-6", family: "sonnet", label: "Sonnet 5.6", efforts: ["low", "high"], defaultEffort: "high" }];
const OPTIONS = { models: MODELS, defaults: { label: "opus", modelId: "claude-opus-5-6" }, catalogs: {}, current: { model: "claude-opus-5-6", effort: null, label: "Sonnet 5.6", differs: true, chosenLabel: "Opus 5.6", accountId: null } };

// The server reads the old account once a screen says it is looked at; readable: the figures it then serves.
async function open(page, { width, theme, path, failed = false, readable = () => false }) {
  const now = Date.now();
  await seedStorage(page, { lang: "en", theme });
  await page.setViewportSize(width === 390 ? PHONE_VIEWPORT : DESKTOP_VIEWPORT);
  await mockApi(page, {
    profile: { id: "owner", name: "Test", theme, primary: true, hasPassword: true },
    sessions: [AGENT],
    quotas: { claude: null, claudeAccounts: accounts(now, { failed }), codex: null, antigravity: null },
    respond: (pathname) => {
      if (pathname === "/api/sessions") return { sessions: [AGENT], assistants: {}, quotas: { claude: null, claudeAccounts: accounts(Date.now(), { failed, read: readable() }), codex: null, antigravity: null } };
      if (pathname.endsWith("/engine-options")) return OPTIONS;
      if (pathname === "/api/modules") return { modules: [], proposals: [] };
      if (pathname === "/api/todos") return { todos: [], folders: [] };
      return undefined;
    },
  });
  await page.goto(path);
}

for (const theme of ["noyau", "light"]) for (const width of [390, 1280]) {
  test(`opening the quota card with an old reading shows fresh figures without a click (${width} px, ${theme})`, async ({ page }) => {
    let readable = false;
    await open(page, { width, theme, path: "/", readable: () => readable });
    const phone = width === 390;
    const scope = page.locator(phone ? ".mobile-home-quotas" : ".quota-board");
    const card = (name) => (phone ? scope.locator("article") : scope.locator(".quota-board-row")).filter({ hasText: name });
    // While it is read: the last figure, marked old and loading; the window renewed since has none.
    await expect(card("Second")).toContainText("37%");
    await expect(card("Second")).toContainText("Reading…");
    await expect(card("Second")).toHaveClass(/is-old/);
    await expect(card("Second")).toHaveClass(/is-reading/);
    await expect(card("Second")).not.toContainText("100%");
    await expect(card("First")).not.toHaveClass(/is-old/);
    readable = true;
    await expect(card("Second")).toContainText("96%", { timeout: 15_000 });
    await expect(card("Second")).toContainText("34%");
    await expect(card("Second")).not.toHaveClass(/is-old|is-reading/);
    for (const gone of ["Reading…", "Read 8 hr. ago", "started before an update", "Renewed since", "No reading yet unavailable"]) await expect(card("Second")).not.toContainText(gone);
    expect(await auditUi(page, { scope: phone ? ".mobile-home-quotas" : ".quota-board" })).toEqual([]);
    await scope.screenshot({ path: `${SHOTS}-card-${width}-${theme}.png` });
  });

  test(`a failed read keeps the figure and says what to do (${width} px, ${theme})`, async ({ page }) => {
    await open(page, { width, theme, path: "/", failed: true });
    const phone = width === 390;
    const scope = page.locator(phone ? ".mobile-home-quotas" : ".quota-board");
    const card = (phone ? scope.locator("article") : scope.locator(".quota-board-row")).filter({ hasText: "Second" });
    const said = "Could not read the quota. Try again. Read 8 hr. ago";
    await expect(card).toContainText("37%");
    await expect(card).toContainText(said);
    expect(await auditUi(page, { scope: phone ? ".mobile-home-quotas" : ".quota-board" })).toEqual([]);
    await scope.screenshot({ path: `${SHOTS}-failed-${width}-${theme}.png` });

    await page.locator(phone ? ".ny-home-top .nyq-trigger" : ".ny-topbar .nyq-trigger").click();
    const panel = page.locator(".nyq-panel");
    await expect(panel.locator(".nyq-account.is-old")).toContainText(said);
    await waitForAnimations(panel, { subtree: false });
    // The sentence wraps inside the panel, at a readable size.
    expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    await expect(panel.locator(".nyq-account.is-old .nyq-empty")).toHaveCSS("font-size", "12px");
    expect(await auditUi(page, { scope: ".nyq-panel" })).toEqual([]);
    await page.screenshot({ path: `${SHOTS}-rings-${width}-${theme}.png` });
  });

  test(`the model button names the model running and marks that it is not the one chosen (${width} px, ${theme})`, async ({ page }) => {
    await open(page, { width, theme, path: "/?session=noyau-agent-source" });
    const chip = page.locator(".terminal-page .agent-chat-compose .engine-chip");
    await expect(chip).toContainText("Sonnet 5.6");
    await expect(chip.locator(".engine-chip-differs")).toBeVisible();
    expect(await auditUi(page, { scope: ".agent-chat-bottom", ...(width === 390 ? { touchMin: 40 } : {}) })).toEqual([]);
    await page.screenshot({ path: `${SHOTS}-pill-${width}-${theme}.png` });
    await chip.click();
    const menu = page.getByRole("menu", { name: "Model" });
    await expect(menu).toContainText("Running Sonnet 5.6, chosen Opus 5.6");
    await expect(menu.getByRole("menuitemradio", { name: /^Opus 5\.6/ })).toHaveAttribute("aria-checked", "true");
    await waitForAnimations(menu, { subtree: false });
    expect(await auditUi(page, { scope: ".ny-dropup" })).toEqual([]);
    await page.screenshot({ path: `${SHOTS}-menu-${width}-${theme}.png` });
  });
}
