// SPDX-License-Identifier: AGPL-3.0-only
import { shotPath } from "./helpers/shots.mjs";
import {test,expect} from '@playwright/test';
import { auditUi } from './ui-audit.mjs';
test.use({locale:'fr-FR'});
test('setup wizard: profile, accounts by buttons, launch the first agent', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/e2e/setup-guide.html');
  await expect(page.getByRole('heading', { name: 'Bienvenue dans Noyau' })).toBeVisible();
  await page.getByRole('button', { name: 'Commencer' }).click();

  // Accounts: status per account, second Claude account added and connected by pasted code.
  await expect(page.getByRole('heading', { name: 'Comptes' })).toBeVisible();
  const claude = page.locator('.setup-engine[data-engine="claude"]');
  await expect(claude).toHaveClass(/ready/);
  await expect(claude.getByText('Connecté · Max')).toBeVisible();
  const codex = page.locator('.setup-engine[data-engine="codex"]');
  await expect(codex.getByText('Non connecté')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Prêt : Claude Code' })).toBeVisible();
  await claude.getByRole('button', { name: 'Ajouter un autre compte Claude Code' }).click();
  await claude.getByRole('textbox', { name: 'Nom du compte' }).fill('Travail');
  await claude.getByRole('button', { name: 'Ajouter', exact: true }).click();
  const work = claude.locator('.setup-account', { hasText: 'Travail' });
  await expect(work.getByRole('link', { name: 'Ouvrir la page de connexion' })).toHaveAttribute('href', /claude\.ai\/oauth/);
  await work.getByRole('textbox', { name: 'Code de connexion' }).fill('abcd-1234#state');
  await work.getByRole('button', { name: 'Valider' }).click();
  await expect(work.getByText('Connecté · Pro')).toBeVisible();
  await expect(claude.getByText('2 comptes connectés')).toBeVisible();
  // Codex: single-use link and code, no terminal.
  await codex.getByRole('button', { name: 'Se connecter' }).click();
  await expect(codex.locator('.setup-login-code')).toHaveText('7P0K-M9U5');
  await expect(codex.getByText('Connexion en cours')).toBeVisible();
  await expect(page.locator('.setup-guide code', { hasText: /login/ })).toBeHidden();
  await page.screenshot({ path: shotPath("setup-accounts.png") });
  await page.getByRole('button', { name: 'Continuer' }).click();

  await expect(page.getByRole('heading', { name: 'Lancer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Créer mon premier projet' })).toBeVisible();
  await page.screenshot({ path: shotPath("setup-end.png") });
  await page.getByRole('button', { name: 'Lancer mon premier agent' }).click();
  await expect.poll(() => page.evaluate(() => window.newAgent)).toBe(1);
  const calls = await page.evaluate(() => window.calls);
  expect(calls.some(([path, method, body]) => path === '/api/setup' && method === 'PUT' && body.completed === true)).toBe(true);
});

// Sticky wizard footer on phone: audit at the bottom of the page, where it no longer covers the content.
const auditSetup = async (page) => { await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight)); return auditUi(page, { scope: '.setup-guide' }); };

// Failing login: automatic retry, understandable message, Try again; desktop and phone audit, dark and light.
for (const [width, theme] of [[1280, 'noyau'], [1280, 'light'], [390, 'noyau'], [390, 'light']]) {
  test(`accounts: login without network, retry, Try again at ${width} px (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/e2e/setup-guide.html?theme=${theme}&login=network`);
    await page.getByRole('button', { name: 'Commencer' }).click();
    expect(await auditSetup(page)).toEqual([]);
    const codex = page.locator('.setup-engine[data-engine="codex"]');
    await codex.getByRole('button', { name: 'Se connecter' }).click();
    await expect(codex.getByText('Nouvel essai automatique')).toBeVisible({ timeout: 10_000 });
    await expect(codex.getByText('Pas de connexion à Internet depuis cette machine')).toBeVisible();
    const failure = codex.getByRole('alert');
    await expect(failure).toContainText('Pas de connexion à Internet', { timeout: 10_000 });
    await expect(failure).toContainText('getaddrinfo ENOTFOUND');
    await expect(codex.getByText('Échec de connexion')).toBeVisible();
    expect(await auditSetup(page)).toEqual([]);
    await page.screenshot({ path: shotPath(`setup-login-failed-${width}-${theme}.png`), fullPage: true });
    await failure.getByRole('button', { name: 'Réessayer' }).click();
    await expect(codex.locator('.setup-login-code')).toHaveText('7P0K-M9U5', { timeout: 10_000 });
    expect(await auditSetup(page)).toEqual([]);
    // "Plus tard" on the screen: the step is noted, nothing is blocked.
    await page.getByRole('button', { name: 'Plus tard' }).click();
    await expect(page.getByRole('heading', { name: 'Lancer' })).toBeVisible();
    expect(await auditSetup(page)).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

for (const width of [390, 768]) {
  test(`wizard ${width} px: check without response, clear message, Try again then Continue without checking`, async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/e2e/setup-guide.html?status=hang');
    await expect(page.getByRole('status').filter({ hasText: 'Vérification de la machine…' })).toBeVisible();
    await page.clock.runFor(5000);
    await expect(page.getByText('plus long que d\'habitude')).toBeVisible();
    await page.clock.runFor(11000);
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Impossible de vérifier la machine');
    await expect(alert).toContainText('La machine n\'a pas répondu en 15 secondes.');
    // Try again reruns the check; it succeeds this time.
    await page.evaluate(() => { window.statusMode = 'ok'; });
    await alert.getByRole('button', { name: 'Réessayer' }).click();
    await expect(page.getByRole('radiogroup', { name: 'Profile' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);

    // Still blocked: you can move on without the check.
    await page.evaluate(() => { window.statusMode = 'hang'; });
    await page.reload();
    await page.clock.runFor(16000);
    await page.getByRole('button', { name: 'Continuer sans vérifier' }).click();
    await expect(page.getByText('Machine non vérifiée')).toBeVisible();
    await page.getByRole('button', { name: 'Commencer' }).click();
    await expect(page.getByRole('heading', { name: 'Comptes' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

for (const [width, theme] of [[1280, 'noyau'], [390, 'light']]) test(`engines install with a button, the command folded for experts (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/e2e/setup-guide.html?theme=${theme}`);
  await page.getByRole('button', { name: 'Commencer' }).click();
  await page.locator('.setup-more > summary').click();
  const gemini = page.locator('.setup-engine[data-engine="gemini"]');
  await expect(gemini.getByText('npm install -g @google/gemini-cli')).toBeHidden();
  await expect(gemini.getByText('Pour les experts : commande équivalente')).toBeVisible();
  expect(await auditUi(page, { scope: '.setup-engine[data-engine="gemini"]' })).toEqual([]);
  await gemini.getByRole('button', { name: 'Installer Gemini CLI' }).click();
  await expect.poll(() => page.evaluate(() => window.registryInstalls)).toEqual(['/api/engine-registry/gemini/install']);
});
