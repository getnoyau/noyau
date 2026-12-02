// SPDX-License-Identifier: AGPL-3.0-only
// Assistant sur un vrai serveur et un HOME vierge : sans moteur, avec un moteur qui se connecte, avec une connexion qui échoue.
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// Faux moteur : « auth … » imite Claude Code, « login … » imite un Codex dont la connexion échoue faute de réseau.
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
  await page.getByRole("button", { name: "Commencer" }).click();
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByRole("heading", { name: /Comptes/ })).toBeVisible();
}

test("HOME vierge sans aucun moteur : rien n'est installé, l'étape reste passable", async ({ browser }) => {
  const noyau = await startIsolatedNoyau({ claudeScript: FAKE_ENGINE, env: { CLAUDE_BIN: null, CODEX_BIN: null }, isolateNode: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 } });
  try {
    await noyau.login(context);
    const page = await context.newPage();
    await openAccounts(page, noyau.url);
    await expect(page.getByText("Aucun compte connecté pour l'instant")).toBeVisible();
    // Claude peut exister dans /usr/local/bin de la machine de test ; Codex, lui, n'est nulle part : bouton d'installation proposé.
    const codex = page.locator('.setup-engine[data-engine="codex"]');
    await expect(codex).toContainText("Non installé");
    await expect(codex.getByRole("button", { name: "Installer Codex" })).toBeVisible();
    await expect(codex.getByText("npm install -g @openai/codex")).toBeVisible();
    await page.getByRole("button", { name: "Plus tard" }).click();
    await expect(page.getByRole("heading", { name: /Accès/ })).toBeVisible();
    await expect(page.locator(".setup-progress button.later")).toHaveCount(1);
  } finally { await context.close(); await noyau.stop(); }
});

test("un moteur installé : lien de connexion, code collé, compte connecté ; une connexion qui échoue est réessayée", async ({ browser }) => {
  test.setTimeout(90_000);
  const noyau = await startIsolatedNoyau({ claudeScript: FAKE_ENGINE });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 } });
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
    expect((await fs.readFile(path.join(noyau.directory, "codex-attempts"), "utf8")).trim().split("\n").length).toBe(2); // un essai + un réessai automatique
    const count = async () => (await fs.readFile(path.join(noyau.directory, "codex-attempts"), "utf8")).trim().split("\n").length;
    await codex.getByRole("button", { name: "Réessayer" }).click();
    await expect.poll(count, { timeout: 20_000 }).toBe(4); // nouvel essai + son réessai automatique
    await expect(alert).toContainText("Pas de connexion à Internet", { timeout: 20_000 });
    await codex.getByRole("button", { name: "Plus tard" }).click();
    await expect(codex.getByRole("alert")).toHaveCount(0);
    await expect(codex.getByText("Non connecté")).toBeVisible();
  } finally { await context.close(); await noyau.stop(); }
});
