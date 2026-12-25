// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";
test.use({ serviceWorkers: "block", locale: "fr-FR" });
// Both pools of a live reading: the card shows Gemini's, never the other one nor a line about it.
const antigravityWindow = (family, label, windowMinutes, remainingPercent) => ({ family, label, windowMinutes, remainingPercent, resetsAt: new Date(Date.now() + 97_200_000).toISOString() });
const ANTIGRAVITY = { defaultModel: "Claude Opus 5.5 (Medium)", plan: { id: "google_ai_pro", label: "Google AI Pro", manual: true }, families: [antigravityWindow("Gemini Models", "5 h", 300, 67), antigravityWindow("Gemini Models", "7 j", 10_080, 86), antigravityWindow("Claude and GPT models", "5 h", 300, 100), antigravityWindow("Claude and GPT models", "7 j", 10_080, 93)] };
for (const theme of ["noyau", "light"]) for (const width of [320, 390, 1280]) test(`Claude quotas per profile visible at ${width}px (${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 850 });
  await seedStorage(page);
  const profile = { id: "owner", name: "Test", theme, primary: true, hasPassword: true };
  const now = Date.now(), checkedAt = new Date(now).toISOString(), resetsAt = new Date(now + 3600000).toISOString();
  const quota = (n) => ({ source: "usage-live", updatedAt: checkedAt, fiveHour: { remainingPercent: n, resetsAt }, sevenDay: { remainingPercent: n + 5, resetsAt } });
  const claudeAccounts = [
    { id: "primary", name: "Compte principal", connected: true, identityKnown: true, duplicateOf: null, quota: quota(35), checkedAt },
    { id: "other", name: "Second", connected: true, identityKnown: true, duplicateOf: "primary", quota: quota(70), checkedAt },
    { id: "duplicate", name: "Doublon", connected: true, identityKnown: true, duplicateOf: "primary", quota: quota(35), checkedAt },
  ];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [{ id: "noyau-agent-source", agentId: "noyau-agent-source", name: "Agent fictif", assistant: "claude", managed: true, canEdit: true, profileId: "owner", claudeAccountId: null, agentStatus: { state: "available" } }, { id: "noyau-agent-agi", name: "Agi", assistant: "antigravity", agentStatus: { state: "available" } }, { id: "noyau-agent-terminal", name: "Terminal", assistant: "shell", agentStatus: { state: "available" } }], assistants: {}, quotas: { claude: quota(35), claudeAccounts, codex: null, antigravity: ANTIGRAVITY } };
    else if (path === "/api/projects") body = { projects: [] };
    else if (path === "/api/modules") body = { modules: [], proposals: [] };
    else if (path === "/api/todos") body = { todos: [], folders: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/");
  const scope = width <= 390 ? page.locator(".mobile-home-quotas") : page.locator(".quota-board");
  const agy = width <= 390 ? scope.locator("article").filter({ hasText: "Antigravity" }) : scope.locator(".quota-board-antigravity");
  await expect(agy).toContainText("67%");
  await expect(agy).toContainText("86%");
  await expect(agy).not.toContainText("100%");
  await expect(agy).not.toContainText("93%");
  await expect(agy).not.toContainText("Gemini");
  await scope.screenshot({ path: test.info().outputPath(`quotas-${width}-${theme}.png`) });
  await expect(agy).not.toContainText("Désactivé");
  await expect(agy).not.toContainText("—");
  expect(await auditUi(page, { scope: width <= 390 ? ".mobile-home-quotas" : ".quota-board" })).toEqual([]);
  await expect(scope.getByText("Claude 1 · Second")).toBeVisible();
  await expect(scope.getByText("Claude 3 · Doublon")).toHaveCount(0);
  const first = width <= 390 ? scope.locator("article").filter({ hasText: "Claude 1 · Second" }) : scope.locator(".quota-board-claude").filter({ hasText: "Claude 1 · Second" });
  const second = width <= 390 ? scope.locator("article").filter({ hasText: "Claude 2 · Doublon" }) : scope.locator(".quota-board-claude").filter({ hasText: "Claude 2 · Doublon" });
  await expect(first).toContainText("70%");
  await expect(first).toContainText("75%");
  await expect(second).toContainText("35%");
  await expect(first).not.toContainText("utilisé");
  await expect(first).not.toContainText("restant");

  if (width > 390) {
    // Desktop: one row per subscription, stacked, bars aligned in a column.
    const a = await first.locator(".quota-board-window b").first().boundingBox(), b = await second.locator(".quota-board-window b").first().boundingBox();
    expect(Math.abs(a.x - b.x)).toBeLessThan(2);
    expect(b.y).toBeGreaterThan(a.y);
  } else {
  const firstBox = await first.boundingBox(), secondBox = await second.boundingBox();
  expect(Math.abs(firstBox.y - secondBox.y)).toBeLessThan(2);
  const firstReading = await (width <= 390 ? first.locator(":scope > div").nth(1) : first.locator(".quota-ring").first()).boundingBox();
  const secondReading = await (width <= 390 ? second.locator(":scope > div").nth(1) : second.locator(".quota-ring").first()).boundingBox();
  expect(Math.abs(firstReading.y - secondReading.y)).toBeLessThan(2);
  expect(firstBox.x).toBeLessThan(secondBox.x);
  const scopeBox = await scope.boundingBox();
  expect(secondBox.x + secondBox.width).toBeLessThanOrEqual(scopeBox.x + scopeBox.width + 1);
  }
  if (width > 390) {
    const breakdown = page.locator(".agent-breakdown span");
    const boxes = await breakdown.evaluateAll((items) => items.map((item) => { const r = item.getBoundingClientRect(); return { x: r.x, y: r.y }; }));
    // List breakdown: one row per engine, left-aligned, in order.
    expect(boxes).toHaveLength(4);
    for (let index = 1; index < boxes.length; index++) {
      expect(boxes[index].x).toBe(boxes[0].x);
      expect(boxes[index].y).toBeGreaterThan(boxes[index - 1].y);
    }
  }
  await expect(scope.getByRole("button", { name: "Changer le compte d’un agent" })).toHaveCount(0);
});

for (const width of [390, 1280]) test(`from Codex, pick the Claude account above the requests at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 850 });
  await seedStorage(page);
  const profile = { id: 'owner', name: 'Test', theme: 'noyau', primary: true, hasPassword: true };
  const accountId = 'claude-0123456789abcdef01234567';
  let migration;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    if (path === '/api/auth/session') body = { authenticated: true, profile };
    else if (path === '/api/profiles') body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === '/api/sessions') body = { sessions: [{ id: 'test-agent', agentId: 'test-agent', name: 'Test agent', assistant: 'codex', managed: true, canEdit: true, profileId: 'owner', agentStatus: { state: 'available' } }], assistants: {}, quotas: { claudeAccounts: [{ id: 'primary', connected: true }, { id: 'claude-aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Premier', connected: true, identityKnown: true, duplicateOf: 'primary' }, { id: accountId, name: 'Second', connected: true, identityKnown: true }] } };
    else if (path === '/api/projects') body = { projects: [] };
    else if (path === '/api/modules') body = { modules: [], proposals: [] };
    else if (path === '/api/sessions/test-agent/migrate') { migration = route.request().postDataJSON(); body = { mode: 'transcript', history: true, session: { id: 'test-agent' } }; }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/?session=test-agent');
  await page.locator('.terminal-toolbar').waitFor();
  if (width < 760) { await page.getByRole('button', { name: 'Actions du fil', exact: true }).click(); await page.getByRole('button', { name: 'Panneau latéral' }).click(); } // phone: summary in the sheet « ••• »
  else if (width <= 900) await page.getByLabel('Basculer sommaire').click();
  await expect(page.locator('.agent-chat-timeline-sidebar')).toHaveClass(/open/);
  // Phone: the summary is a modal drawer; close it before going back to the header.
  if (width < 760) { await page.locator('.agent-chat-timeline-drawer').getByRole('button', { name: 'Fermer' }).click(); await expect(page.locator('.agent-chat-timeline-drawer')).toBeHidden(); }
  // « ••• » menu: native system list on a phone, « Moteur » sub-page on desktop.
  await page.locator('.terminal-toolbar').waitFor();
  if (width < 760) {
    await page.getByRole('button', { name: 'Actions du fil', exact: true }).click();
    const picker = page.getByLabel('Fournisseur');
    await expect(picker.locator(`option[value="claude:${accountId}"]`)).toHaveText(/^Claude 2 · Second/);
    await expect(picker.locator('option[value^="claude:"]')).toHaveCount(2);
    await expect(picker.locator('option[value="claude:primary"]')).toHaveCount(0);
    await picker.selectOption(`claude:${accountId}`);
  } else {
    await page.getByLabel('Actions de l’agent').click();
    await page.getByRole('button', { name: /^Moteur/ }).click();
    const choices = page.getByRole('radiogroup', { name: 'Moteur' });
    await expect(choices.getByRole('radio', { name: /^Claude \d/ })).toHaveCount(2);
    await choices.getByRole('radio', { name: /^Claude 2 · Second/ }).click();
  }
  // In-app confirmation replaced window.confirm.
  const confirm = page.getByRole('alertdialog').filter({ has: page.getByRole('heading', { name: 'Changer de fournisseur' }) });
  await expect(confirm).toContainText('Basculer « Test agent » vers Claude ?');
  expect(migration).toBeUndefined();
  await confirm.getByRole('button', { name: 'Basculer' }).click();
  await expect.poll(() => migration).toEqual({ target: 'claude', claudeAccountId: accountId });
});

test('the active main Claude account automatically matches the first named account', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await seedStorage(page);
  const profile = { id: 'owner', name: 'Test', theme: 'noyau', primary: true, hasPassword: true };
  const first = 'claude-aaaaaaaaaaaaaaaaaaaaaaaa', second = 'claude-bbbbbbbbbbbbbbbbbbbbbbbb';
  let switched;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    if (path === '/api/auth/session') body = { authenticated: true, profile };
    else if (path === '/api/profiles') body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === '/api/sessions') body = { sessions: [{ id: 'test-agent', name: 'Test agent', assistant: 'claude', claudeAccountId: null, managed: true, canEdit: true, profileId: 'owner', agentStatus: { state: 'available' } }], assistants: {}, quotas: { claudeAccounts: [{ id: 'primary', connected: true }, { id: first, name: 'Premier', connected: true, identityKnown: true, duplicateOf: 'primary' }, { id: second, name: 'Second', connected: true, identityKnown: true }] } };
    else if (path === '/api/projects') body = { projects: [] };
    else if (path === '/api/modules') body = { modules: [], proposals: [] };
    else if (path === '/api/sessions/test-agent/claude-account') { switched = route.request().postDataJSON(); body = { ok: true }; }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/?session=test-agent');
  await page.locator('.terminal-toolbar').waitFor();
  await page.getByLabel('Actions de l’agent').click();
  await page.getByRole('button', { name: /^Moteur/ }).click();
  const choices = page.getByRole('radiogroup', { name: 'Moteur' });
  await expect(choices.getByRole('radio', { name: /^Claude 1/ })).toHaveAttribute('aria-checked', 'true');
  await expect(choices.getByRole('radio', { name: /^Claude \d/ })).toHaveCount(2);
  await choices.getByRole('radio', { name: /^Claude 2/ }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('nouvelle session Claude');
  expect(switched).toBeUndefined();
  await confirm.getByRole('button', { name: 'Confirmer' }).click();
  await expect.poll(() => switched).toEqual({ accountId: second });
});

// A lapsed token Noyau could not renew: its own notice and a way to reconnect, instead of « Quota indisponible ou ancien ».
for (const width of [390, 1280]) for (const theme of ["noyau", "light"]) test(`expired Claude token: notice and Reconnecter at ${width}px (${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 850 });
  await seedStorage(page);
  const profile = { id: "owner", name: "Test", theme, primary: true, hasPassword: true };
  const now = Date.now(), checkedAt = new Date(now).toISOString(), resetsAt = new Date(now + 3600000).toISOString();
  const claudeAccounts = [
    { id: "claude-aaaaaaaaaaaaaaaaaaaaaaaa", name: "Premier", connected: true, identityKnown: true, duplicateOf: null, checkedAt, quota: { source: "usage-live", updatedAt: checkedAt, fiveHour: { remainingPercent: 60, resetsAt }, sevenDay: { remainingPercent: 80, resetsAt } } },
    { id: "claude-bbbbbbbbbbbbbbbbbbbbbbbb", name: "Second", connected: true, identityKnown: true, duplicateOf: null, checkedAt, tokenExpired: true, quota: { source: "usage-live", updatedAt: new Date(now - 9 * 3600000).toISOString(), fiveHour: { remainingPercent: 90, resetsAt }, sevenDay: null } },
    { id: "claude-cccccccccccccccccccccccc", name: "Troisième", connected: true, identityKnown: true, duplicateOf: null, checkedAt, tokenExpired: true, quota: null },
  ];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], assistants: {}, quotas: { claudeAccounts, codex: null, antigravity: null } };
    else if (path === "/api/projects") body = { projects: [] };
    else if (path === "/api/modules") body = { modules: [], proposals: [] };
    else if (path === "/api/todos") body = { todos: [], folders: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/");
  const mobile = width <= 390;
  const scope = mobile ? page.locator(".mobile-home-quotas") : page.locator(".quota-board");
  const expired = mobile ? scope.locator("article").filter({ hasText: "Second" }) : scope.locator(".quota-board-claude").filter({ hasText: "Second" });
  await expect(expired).toContainText("Jeton expiré");
  await expect(expired).not.toContainText("Quota indisponible ou ancien");
  await expect(scope.locator(mobile ? "article" : ".quota-board-claude").filter({ hasText: "Premier" })).not.toContainText("Jeton expiré");
  const { auditUi } = await import("./ui-audit.mjs");
  expect(await auditUi(page, { scope: mobile ? ".mobile-home-quotas" : ".quota-board", ...(mobile ? { touchMin: 40 } : {}) })).toEqual([]);
  if (!mobile) {
    // No reading, notice and Reconnect share one line instead of stacking on three.
    const status = scope.locator(".quota-board-claude").filter({ hasText: "Troisième" }).locator(".quota-board-status");
    const tops = await status.locator(":scope > *").evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top + node.getBoundingClientRect().height / 2)));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
  }
  // Reconnect opens the guided sign-in window for that account, right on the home page.
  const login = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/setup/accounts/claude/claude-bbbbbbbbbbbbbbbbbbbbbbbb/login");
  await expired.getByRole("button", { name: "Reconnecter" }).click();
  await expect(page.getByRole("dialog", { name: "Connexion à Claude 2 · Second" })).toBeVisible();
  await login;
  await expect(page.locator(".page.settings-page")).toHaveCount(0);
});
