// SPDX-License-Identifier: AGPL-3.0-only
// Per-user subscriptions and bidirectional sharing: a member adds their own subscription and shares it; both sides manage shares in Settings, Shared and Admin.
import { test, expect, request as playwrightRequest } from "@playwright/test";
import { startIsolatedNoyau, TOKEN } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
const PASSWORD = "Alice-abonnements-42";
const SHOTS = process.env.NOYAU_SHOTS_DIR;
const ADMIN_CLAUDE = "claude-aaaaaaaaaaaaaaaaaaaaaaaa";
let noyau;
let http;
let aliceClaudeId;

test.describe.configure({ mode: "serial", timeout: 45_000 });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  noyau = await startIsolatedNoyau({
    claudeScript: "#!/bin/sh\nexit 0\n",
    files: {
      "claude-accounts.json": JSON.stringify({ [ADMIN_CLAUDE]: { name: "Claude Admin" } }),
    },
  });
  http = await playwrightRequest.newContext({ ignoreHTTPSErrors: true, baseURL: noyau.url });
  const token = (await (await http.post("/api/auth", { data: { token: TOKEN } })).json()).token;
  const headers = { authorization: `Bearer ${token}` };
  const call = async (method, url, data) => {
    const response = await http.fetch(url, { method, headers, data });
    expect(response.ok(), `${method} ${url} ${response.status()} ${await response.text()}`).toBeTruthy();
    return response.json();
  };
  await call("POST", "/api/profiles", { name: "Alice", password: PASSWORD, role: "user", grants: { agents: true }, appearance: { mode: "system" } });
});

test.afterAll(async () => {
  await http?.dispose();
  await noyau?.stop();
});

async function loginAs(page, who, { width = 1280, height = 800, theme = "noyau", lang = "fr" } = {}) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: theme === "light" ? "light" : "dark" });
  await page.goto(`${noyau.url}/version.json`);
  const payload = who === "admin" ? { token: TOKEN } : { identifier: "alice", password: PASSWORD };
  const ok = await page.evaluate(async (body) => {
    const response = await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return response.ok;
  }, payload);
  expect(ok).toBe(true);
  await seedStorage(page, { theme, lang });
}

test("member adds their own Claude account and shares it selectively with admin", async ({ page }) => {
  await loginAs(page, "alice", { width: 1280, height: 800, theme: "noyau" });
  await page.goto(`${noyau.url}/?view=settings&section=moteurs`);

  const claudeCard = page.locator(".claude-accounts-settings");
  await expect(claudeCard).toBeVisible({ timeout: 15_000 });
  await claudeCard.getByRole("button", { name: "Ajouter un compte à Claude" }).click();
  await claudeCard.getByLabel("Nom du compte Claude").fill("Claude Alice");
  const created = page.waitForResponse((response) => response.url().endsWith("/api/claude-accounts") && response.request().method() === "POST");
  await claudeCard.getByRole("button", { name: "Ajouter un compte", exact: true }).click();
  expect((await created).status()).toBe(201);
  // The list reload inspects every account's sign-in first: slow on a loaded machine.
  await expect(claudeCard).toContainText("Claude Alice", { timeout: 30_000 });
  // Close the guided sign-in modal that opens automatically once the new account is listed.
  const modal = page.getByRole("dialog");
  await expect(modal).toBeVisible({ timeout: 5_000 });
  // Under load the freshly opened modal may not listen yet: press again until it closes.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });

  const shareCard = page.locator("#partage-abonnements");
  await expect(shareCard).toBeVisible();
  await expect(shareCard).toContainText("Test");

  await shareCard.getByRole("button", { name: "Modifier" }).click();
  await shareCard.getByRole("radio", { name: "Au choix" }).click();
  await shareCard.getByRole("checkbox", { name: /Claude · Claude Alice/ }).check();

  // Audit the open editor at desktop width.
  expect(await auditUi(page, { scope: "#partage-abonnements" })).toEqual([]);
  if (SHOTS) await shareCard.screenshot({ path: `${SHOTS}/subshare-member-editor-desktop.png` });

  await shareCard.getByRole("button", { name: "Enregistrer" }).click();
  await expect(shareCard).toContainText("Claude · Claude Alice");

  const shares = await page.evaluate(() => fetch("/api/subscription-shares").then((r) => r.json()));
  expect(shares.mine.some((item) => item.name === "Claude Alice")).toBe(true);
  aliceClaudeId = shares.mine.find((item) => item.name === "Claude Alice").key;
  expect(shares.given).toEqual([{ profileId: "admin", grant: [aliceClaudeId] }]);
});

test("admin sees Alice's shared subscription, shares all back, and Shared + Admin views audit cleanly", async ({ page }) => {
  for (const [label, width, height, theme] of [
    ["desktop-dark", 1280, 800, "noyau"],
    ["phone-dark", 390, 844, "noyau"],
    ["desktop-light", 1280, 800, "light"],
  ]) {
    await loginAs(page, "admin", { width, height, theme });
    await page.goto(`${noyau.url}/?view=settings&section=moteurs`);
    const shareCard = page.locator("#partage-abonnements");
    await expect(shareCard).toBeVisible({ timeout: 30_000 });
    await expect(shareCard).toContainText("Alice te partage");
    await expect(shareCard).toContainText("Claude · Claude Alice");

    if (label === "desktop-dark") {
      await shareCard.getByRole("button", { name: "Modifier" }).click();
      await shareCard.getByRole("radio", { name: "Tous" }).click();
      await shareCard.getByRole("button", { name: "Enregistrer" }).click();
      await expect(shareCard).toContainText("Tous mes abonnements");
    }

    expect(await auditUi(page, { scope: "#partage-abonnements" })).toEqual([]);
    if (SHOTS) await shareCard.screenshot({ path: `${SHOTS}/subshare-settings-${label}.png` });

    // Shared view: "Partagé avec moi" and "Partagé par moi".
    await page.goto(`${noyau.url}/?view=shared`);
    const shared = page.locator(".nysw");
    await expect(shared).toBeVisible({ timeout: 30_000 });
    await expect(shared).toContainText("Claude · Claude Alice");
    expect(await auditUi(page, { scope: ".nysw" })).toEqual([]);
    if (SHOTS) await shared.screenshot({ path: `${SHOTS}/subshare-shared-${label}.png` });

    await shared.getByRole("tab", { name: /Par moi/ }).click();
    await expect(shared).toContainText("Tous mes abonnements");
    expect(await auditUi(page, { scope: ".nysw" })).toEqual([]);
  }
});
