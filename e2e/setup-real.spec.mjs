// SPDX-License-Identifier: AGPL-3.0-only
// Wizard on a real server and a blank HOME: no engine, an engine that connects, a connection that fails.
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { DESKTOP_VIEWPORT } from "./helpers/devices.mjs";

// Fake engine: "auth ..." imitates Claude Code, "login ..." imitates a Codex whose login fails for lack of network.
const FAKE_ENGINE = `#!/bin/sh
dir="\${CLAUDE_CONFIG_DIR:-$HOME}"
case "$1 $2" in
  "--version "*) echo "1.0.0"; exit 0;;
  "auth status") if [ -f "$dir/.fake-ok" ]; then echo '{"loggedIn":true,"authMethod":"claude.ai","email":"demo@example.test","orgId":"org-demo","subscriptionType":"pro"}'; else echo '{"loggedIn":false}'; fi; exit 0;;
  "auth login") echo "Open this link to sign in:"; echo "https://claude.example.test/oauth/authorize?state=demo"; printf "Paste code here if prompted > "; read code; [ -n "$code" ] && touch "$dir/.fake-ok"; echo "Login successful."; exit 0;;
  "login status") echo "Not logged in"; exit 1;;
  "login --device-auth") echo x >> "$HOME/codex-attempts"; echo "Error: fetch failed: getaddrinfo ENOTFOUND auth.example.test"; exit 1;;
esac
exit 0
`;

async function openAccounts(page, url) {
  await page.goto(`${url}/?view=setup`);
  // Profile first, then the accounts; the engine probe runs real binaries and can take seconds on a busy machine.
  const probed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/setup/accounts");
  await page.getByRole("button", { name: "Commencer" }).click();
  await expect(page.getByRole("heading", { name: /Comptes/ })).toBeVisible();
  await probed;
}

test("blank HOME with no engine: nothing is installed, the step can be skipped", async ({ browser }) => {
  const noyau = await startIsolatedNoyau({ claudeScript: FAKE_ENGINE, env: { CLAUDE_BIN: null, CODEX_BIN: null }, isolateNode: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: DESKTOP_VIEWPORT });
  try {
    await noyau.login(context);
    const page = await context.newPage();
    await openAccounts(page, noyau.url);
    await expect(page.getByText("Aucun compte connecté pour l'instant")).toBeVisible();
    // Claude may exist in /usr/local/bin on the test machine; Codex is nowhere: install button offered.
    const codex = page.locator('.setup-engine[data-engine="codex"]');
    await expect(codex).toContainText("Non installé");
    await expect(codex.getByRole("button", { name: "Installer Codex" })).toBeVisible();
    // The terminal command is folded away for experts.
    await codex.getByText("Pour les experts : commande équivalente").click();
    await expect(codex.getByText("npm install -g @openai/codex")).toBeVisible();
    await page.getByRole("button", { name: "Plus tard" }).click();
    await expect(page.getByRole("heading", { name: "Lancer" })).toBeVisible();
    await expect(page.locator(".setup-progress button.later")).toHaveCount(1);
  } finally { await context.close(); await noyau.stop(); }
});

test("an installed engine: login link, pasted code, connected account; a failing login is retried", async ({ browser }) => {
  test.setTimeout(90_000);
  const noyau = await startIsolatedNoyau({ claudeScript: FAKE_ENGINE });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: DESKTOP_VIEWPORT });
  try {
    await noyau.login(context);
    const page = await context.newPage();
    await openAccounts(page, noyau.url);
    const claude = page.locator('.setup-engine[data-engine="claude"]');
    await expect(claude).toContainText("Installé");
    await claude.getByRole("button", { name: "Se connecter" }).first().click();
    await expect(claude.getByRole("link", { name: "Ouvrir la page de connexion" })).toHaveAttribute("href", "https://claude.example.test/oauth/authorize?state=demo");
    await claude.getByLabel("Code de connexion").fill("code-demo-123");
    await claude.getByRole("button", { name: "Valider" }).click();
    await expect(claude.getByText(/Connecté · /)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Prêt : Claude Code/)).toBeVisible({ timeout: 10_000 });

    const codex = page.locator('.setup-engine[data-engine="codex"]');
    await codex.getByRole("button", { name: "Se connecter" }).first().click();
    const alert = codex.getByRole("alert");
    await expect(alert).toContainText("Pas de connexion à Internet", { timeout: 20_000 });
    expect((await fs.readFile(path.join(noyau.directory, "codex-attempts"), "utf8")).trim().split("\n").length).toBe(2); // one attempt + one automatic retry
    const count = async () => (await fs.readFile(path.join(noyau.directory, "codex-attempts"), "utf8")).trim().split("\n").length;
    await codex.getByRole("button", { name: "Réessayer" }).click();
    await expect.poll(count, { timeout: 20_000 }).toBe(4); // new attempt + its automatic retry
    await expect(alert).toContainText("Pas de connexion à Internet", { timeout: 20_000 });
    await codex.getByRole("button", { name: "Plus tard" }).click();
    await expect(codex.getByRole("alert")).toHaveCount(0);
    await expect(codex.getByText("Non connecté")).toBeVisible();
  } finally { await context.close(); await noyau.stop(); }
});
