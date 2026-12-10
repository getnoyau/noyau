// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
test.use({ serviceWorkers: "block", locale: "fr-FR" });

// One plan badge per subscription, read by the server; unknown plan (Antigravity, "Perso") = no badge.
const now = Date.now(), at = new Date(now).toISOString(), resetsAt = new Date(now + 3_600_000).toISOString();
const claudeQuota = (n) => ({ source: "usage-live", updatedAt: at, fiveHour: { remainingPercent: n, resetsAt }, sevenDay: { remainingPercent: n + 5, resetsAt } });
const windows = (n) => [{ label: "5 h", remainingPercent: n, resetsAt, windowMinutes: 300 }, { label: "7 j", remainingPercent: n + 10, resetsAt, windowMinutes: 10_080 }];
const plan = (id, label) => ({ id, label });
const CLAUDE_ID = "claude-0123456789abcdef01234567";

async function mockApi(page, theme) {
  const profile = { id: "owner", name: "Test", theme, primary: true, hasPassword: true };
  const claudeAccounts = [{ id: CLAUDE_ID, name: "Travail", connected: true, plan: plan("max_5x", "Max 5x"), identityKnown: true, duplicateOf: null, quota: claudeQuota(60), checkedAt: at }];
  const codexAccounts = [
    { id: "codex-aaaaaaaaaaaaaaaaaaaaaaaa", name: "Équipe", connected: true, method: "ChatGPT", plan: plan("team", "Team"), quota: windows(40), enabled: true },
    { id: "codex-bbbbbbbbbbbbbbbbbbbbbbbb", name: "Perso", connected: true, method: "ChatGPT", plan: null, quota: windows(80), enabled: true },
  ];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], assistants: { claude: true, codex: true, antigravity: true }, quotas: { codex: { windows: windows(70), plan: plan("plus", "Plus"), updatedAt: at, source: "live" }, claude: claudeQuota(60), claudeAccounts, antigravity: { windows: windows(90), updatedAt: at } } };
    else if (path === "/api/codex-accounts") body = { accounts: codexAccounts };
    else if (path === "/api/claude-accounts") body = { accounts: claudeAccounts.map((account) => ({ ...account, loginCommand: "claude auth login" })) };
    else if (path === "/api/subscriptions") body = { autoSwitch: "off", accountsAvailable: true, items: [
      { key: `claude:${CLAUDE_ID}`, engine: "claude", accountId: CLAUDE_ID, name: "Travail", plan: plan("max_5x", "Max 5x"), enabled: true },
      { key: "claude:claude-expired", engine: "claude", accountId: "claude-expired", name: "Ancien", plan: null, enabled: true, status: "tokenExpired", loginCommand: "claude auth login", planDetected: false, plans: [{ id: "pro", label: "Pro" }, { id: "max_5x", label: "Max 5x" }] },
      { key: "codex", engine: "codex", accountId: null, name: null, plan: plan("plus", "Plus"), enabled: true },
      ...codexAccounts.map((account) => ({ key: `codex:${account.id}`, engine: "codex", accountId: account.id, name: account.name, plan: account.plan, enabled: true })),
      { key: "antigravity", engine: "antigravity", accountId: null, name: null, enabled: true },
    ] };
    else if (path === "/api/engine-registry") body = { canInstall: false, engines: [{ id: "kiro", label: "Kiro", installed: true, version: "1.2.0", auth: { state: "connected", via: "kiro-cli whoami", plan: plan("pro", "Pro") } }, { id: "cursor", label: "Cursor", installed: true, version: "2025.11.25", auth: { state: "connected", via: "cursor-agent status" } }] };
    else if (path === "/api/projects") body = { projects: [] };
    else if (path === "/api/modules") body = { modules: [], proposals: [] };
    else if (path === "/api/todos") body = { todos: [], folders: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

const badges = (locator) => locator.locator(".quota-plan-badge");

for (const theme of ["noyau", "light"]) for (const width of [1280, 390]) {
  test(`plan badges for each subscription, ${theme}, ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", value); sessionStorage.setItem("noyau:demo-tour-seen", "1"); }, theme);
    await mockApi(page, theme);
    await page.goto("/");
    const mobile = width <= 390;
    const scope = page.locator(mobile ? ".mobile-home-quotas" : ".quota-board");
    const row = (text) => (mobile ? scope.locator("article") : scope.locator(".quota-board-row")).filter({ hasText: text });
    await expect(badges(row(mobile ? "Codex" : "Codex · Principal")).first()).toHaveText(/plus/i);
    await expect(badges(row("Claude"))).toHaveText(/max 5x/i);
    if (!mobile) {
      await expect(badges(row("Codex · Équipe"))).toHaveText(/team/i);
      await expect(badges(row("Codex · Perso"))).toHaveCount(0);
    }
    await expect(badges(row("Antigravity"))).toHaveCount(0);
    await expect(scope).not.toContainText("Inconnu");
    await page.screenshot({ path: shotPath(`plan-badges-home-${theme}-${width}.png`) });
    expect(await auditUi(page, { scope: mobile ? ".mobile-home-quotas" : ".quota-board" })).toEqual([]);

    await page.goto("/?view=settings&section=moteurs");
    const section = page.locator("#reglages-moteurs");
    await expect(section).toBeVisible();
    const subscriptions = section.locator(".nysub");
    await expect(badges(subscriptions.locator(".nysub-item", { hasText: "Compte habituel de ce PC" }))).toHaveText(/plus/i);
    await expect(badges(subscriptions.locator(".nysub-item", { hasText: "Travail" }))).toHaveText(/max 5x/i);
    await expect(badges(subscriptions.locator(".nysub-item", { hasText: "Perso" }))).toHaveCount(0);
    await expect(badges(subscriptions.locator(".nysub-item", { hasText: "Antigravity" }))).toHaveCount(0);
    // An expired account says so and offers Reconnect under its name; quota ring, up/down and switch share the name's line on the right.
    const expired = subscriptions.locator(".nysub-item", { hasText: "Ancien" });
    await expect(expired.locator(".nysub-status")).toHaveText("Jeton expiré");
    await expect(expired.getByRole("button", { name: "Reconnecter" })).toBeVisible();
    if (!mobile) {
      const centers = await expired.locator(".nysub-controls > *").evaluateAll((nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return { mid: box.top + box.height / 2, left: box.left }; }));
      expect(centers).toHaveLength(4);
      expect(Math.max(...centers.map((c) => c.mid)) - Math.min(...centers.map((c) => c.mid))).toBeLessThanOrEqual(2);
      const name = await expired.locator("b").boundingBox();
      expect(centers[0].left).toBeGreaterThan(name.x + name.width);
      const reconnect = await expired.getByRole("button", { name: "Reconnecter" }).boundingBox();
      expect(reconnect.y).toBeGreaterThan(name.y + name.height - 1);
    }
    await expect(badges(section.locator(".claude-accounts-settings .engine-row", { hasText: "Travail" }))).toHaveText(/max 5x/i);
    await expect(badges(section.locator(".codex-accounts-settings .engine-row", { hasText: "Équipe" }))).toHaveText(/team/i);
    await expect(badges(section.locator(".codex-accounts-settings .engine-row", { hasText: "Perso" }))).toHaveCount(0);
    await expect(badges(section.locator(".engine-providers-settings .engine-row", { hasText: "Kiro" }))).toHaveText(/pro/i);
    await expect(badges(section.locator(".engine-providers-settings .engine-row", { hasText: "Cursor" }))).toHaveCount(0);
    // The badge sits on the name line and stays inside its row.
    for (const badge of await badges(section).all()) {
      const box = await badge.boundingBox(), parent = await badge.locator("xpath=..").boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      expect(box.width).toBeLessThan(90);
      expect(box.y).toBeGreaterThanOrEqual(parent.y - 2);
      expect(box.y + box.height).toBeLessThanOrEqual(parent.y + parent.height + 2);
    }
    await section.screenshot({ path: shotPath(`plan-badges-settings-${theme}-${width}.png`) });
    expect(await auditUi(page, { scope: "#reglages-moteurs" })).toEqual([]);
  });
}
