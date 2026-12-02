// SPDX-License-Identifier: AGPL-3.0-only
import {test,expect} from '@playwright/test';
import { auditUi } from './ui-audit.mjs';
test.use({locale:'fr-FR'});
test('assistant d\'installation : pour qui, comptes, accès, projet laissé pour plus tard, outils, fin', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/e2e/setup-guide.html');
  await expect(page.getByRole('heading', { name: 'Bienvenue dans Noyau' })).toBeVisible();
  await page.getByRole('button', { name: 'Commencer' }).click();

  // Une décision : « Juste moi » recommandé et coché par défaut.
  const audience = page.getByRole('radiogroup', { name: 'Pour qui' });
  await expect(audience.getByRole('radio', { name: /Juste moi/ })).toHaveAttribute('aria-checked', 'true');
  await expect(audience.getByRole('radio', { name: /Juste moi/ })).toContainText('Recommandé');
  await audience.getByRole('radio', { name: /Équipe \/ famille/ }).click();
  await expect(audience.getByRole('radio', { name: /Équipe \/ famille/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Continuer' }).click();

  // Comptes : état par compte, deuxième compte Claude ajouté et connecté par code collé.
  await expect(page.getByRole("note").filter({ hasText: "peut enfreindre les conditions" })).toBeVisible();
  const claude = page.locator('.setup-engine[data-engine="claude"]');
  await expect(claude).toHaveClass(/ready/);
  await expect(claude.getByText('Connecté · Max')).toBeVisible();
  const codex = page.locator('.setup-engine[data-engine="codex"]');
  await expect(codex.getByText('Non connecté')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Prêt : Claude Code' })).toBeVisible();
  await expect(page.locator('.setup-engine[data-engine="antigravity"]').getByText('Non installé')).toBeVisible();
  await expect(page.getByText('Autre moteur (1)')).toBeVisible();
  await claude.getByRole('button', { name: 'Ajouter un autre compte Claude Code' }).click();
  await claude.getByRole('textbox', { name: 'Nom du compte' }).fill('Travail');
  await claude.getByRole('button', { name: 'Ajouter', exact: true }).click();
  const work = claude.locator('.setup-account', { hasText: 'Travail' });
  await expect(work.getByRole('link', { name: 'Ouvrir la page de connexion' })).toHaveAttribute('href', /claude\.ai\/oauth/);
  await work.getByRole('textbox', { name: 'Code de connexion' }).fill('abcd-1234#state');
  await work.getByRole('button', { name: 'Valider' }).click();
  await expect(work.getByText('Connecté · Pro')).toBeVisible();
  await expect(claude.getByText('2 comptes connectés')).toBeVisible();
  // Codex : lien et code à usage unique, sans terminal.
  await codex.getByRole('button', { name: 'Se connecter' }).click();
  await expect(codex.locator('.setup-login-code')).toHaveText('7P0K-M9U5');
  await expect(codex.getByText('Connexion en cours')).toBeVisible();
  await page.screenshot({ path: 'test-results/setup-accounts.png' });
  await page.getByRole('button', { name: 'Continuer' }).click();

  // Accès : la maison par défaut (QR) ; Noyau Connect en tête, recommandé, ouvre l'appairage ; « mon propre VPN » ouvre le panneau d'exposition.
  const access = page.getByRole('radiogroup', { name: 'Depuis où ouvrir Noyau' });
  await expect(access.getByRole('radio', { name: /Seulement à la maison/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.setup-phone').getByText('https://192.168.1.50:4243')).toBeVisible();
  await expect(page.locator('.setup-phone .setup-qr svg')).toBeVisible();
  const home = access.getByRole('radio', { name: /Partout, avec Noyau Connect/ });
  await expect(home).toContainText('Recommandé');
  await expect(home).toContainText('14 jours gratuits sans carte bancaire');
  await expect(access.getByRole('radio').first()).toHaveAccessibleName(/Noyau Connect/);
  await home.click();
  await page.getByRole('button', { name: 'Appairer avec Noyau Connect' }).click();
  await expect(page.getByLabel("Code d'appairage")).toHaveText('K7QM-4XPA');
  await page.screenshot({ path: 'test-results/setup-noyau-home.png' });
  await access.getByRole('radio', { name: /Mon propre VPN ou tunnel/ }).click();
  const modes = page.getByRole('radiogroup', { name: "Mode d'accès" });
  await expect(modes.getByText('Recommandé')).toBeVisible();
  await modes.getByRole('radio', { name: /VPN \(Tailscale, WireGuard/ }).click();
  await expect(page.getByText('Interface WireGuard active')).toBeVisible();
  await modes.getByRole('radio', { name: /Tunnel sans ouvrir de port/ }).click();
  await page.getByRole('textbox', { name: /URL publique/ }).fill('https://noyau.example.com');
  await page.getByRole('textbox', { name: /URL publique/ }).blur();
  await expect(page.getByText('cloudflared tunnel route dns noyau noyau.example.com')).toBeVisible();
  await page.getByRole('button', { name: 'Utiliser ce mode' }).click();
  await expect(modes.getByRole('radio', { name: /Tunnel sans ouvrir de port/ })).toContainText('Actif');
  await page.getByRole('button', { name: 'Continuer' }).click();

  // Projet laissé pour plus tard : l'onglet le signale.
  await expect(page.getByRole('heading', { name: 'Projet' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Créer mon premier projet' })).toBeVisible();
  await page.getByRole('button', { name: 'Plus tard' }).click();
  await expect(page.getByRole('button', { name: 'Projet · plus tard' })).toHaveClass(/later/);

  const budget = page.locator('.setup-modules label', { hasText: 'Budget' });
  await budget.click();
  await expect(budget.locator('input')).toBeChecked();
  await page.getByRole('button', { name: 'Continuer' }).click();

  await expect(page.getByRole('heading', { name: "C'est prêt" })).toBeVisible();
  await expect(page.getByText('Il reste 1 point', { exact: false })).toBeVisible();
  const project = page.locator('.setup-summary li', { hasText: 'Projet' });
  await expect(project.getByRole('button', { name: 'Faire maintenant : Projet' })).toBeVisible();
  await expect(page.getByText('Inviter ton équipe ou ta famille')).toBeVisible();
  await page.screenshot({ path: 'test-results/setup-end.png' });
  await page.getByRole('button', { name: 'Lancer mon premier agent' }).click();
  await expect.poll(() => page.evaluate(() => window.newAgent)).toBe(1);
  const calls = await page.evaluate(() => window.calls);
  expect(calls).toContainEqual(['/api/config/modules', 'PUT', { modules: { projects: true, todos: true, calendar: false, groceries: false, budget: true } }]);
  expect(calls).toContainEqual(['/api/exposure', 'PUT', { mode: 'tunnel', publicUrl: 'https://noyau.example.com' }]);
  expect(calls).toContainEqual(['/api/setup', 'PUT', { completed: true, remote: 'tunnel', audience: 'team', skipped: ['project'] }]);
});

// Pied d'assistant collant au téléphone : on audite en bas de page, là où il ne recouvre plus le contenu.
const auditSetup = async (page) => { await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight)); return auditUi(page, { scope: '.setup-guide' }); };

// Connexion qui échoue : nouvel essai automatique, message compréhensible, Réessayer ; audit bureau et téléphone, sombre et clair.
for (const [width, theme] of [[1280, 'noyau'], [1280, 'light'], [390, 'noyau'], [390, 'light']]) {
  test(`comptes : connexion sans réseau, nouvel essai, Réessayer à ${width} px (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/e2e/setup-guide.html?theme=${theme}&login=network`);
    await page.getByRole('button', { name: 'Commencer' }).click();
    expect(await auditSetup(page)).toEqual([]);
    await page.getByRole('button', { name: 'Continuer' }).click();
    const codex = page.locator('.setup-engine[data-engine="codex"]');
    await codex.getByRole('button', { name: 'Se connecter' }).click();
    await expect(codex.getByText('Nouvel essai automatique')).toBeVisible({ timeout: 10_000 });
    await expect(codex.getByText('Pas de connexion à Internet depuis cette machine')).toBeVisible();
    const failure = codex.getByRole('alert');
    await expect(failure).toContainText('Pas de connexion à Internet', { timeout: 10_000 });
    await expect(failure).toContainText('getaddrinfo ENOTFOUND');
    await expect(codex.getByText('Échec de connexion')).toBeVisible();
    expect(await auditSetup(page)).toEqual([]);
    await page.screenshot({ path: `test-results/setup-login-failed-${width}-${theme}.png`, fullPage: true });
    await failure.getByRole('button', { name: 'Réessayer' }).click();
    await expect(codex.locator('.setup-login-code')).toHaveText('7P0K-M9U5', { timeout: 10_000 });
    expect(await auditSetup(page)).toEqual([]);
    // « Plus tard » sur l'écran : l'étape est notée, rien n'est bloqué.
    await page.getByRole('button', { name: 'Plus tard' }).click();
    await expect(page.getByRole('radiogroup', { name: 'Depuis où ouvrir Noyau' })).toBeVisible();
    expect(await auditSetup(page)).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

for (const width of [390, 768]) {
  test(`assistant ${width} px : vérification sans réponse, message clair, Réessayer puis Continuer sans vérifier`, async ({ page }) => {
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
    // Réessayer relance la vérification ; elle aboutit cette fois.
    await page.evaluate(() => { window.statusMode = 'ok'; });
    await alert.getByRole('button', { name: 'Réessayer' }).click();
    await expect(page.locator('.setup-machine, .setup-lead').first()).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);

    // Toujours bloqué : on peut avancer sans vérification.
    await page.evaluate(() => { window.statusMode = 'hang'; });
    await page.reload();
    await page.clock.runFor(16000);
    await page.getByRole('button', { name: 'Continuer sans vérifier' }).click();
    await expect(page.getByText('Machine non vérifiée')).toBeVisible();
    await page.getByRole('button', { name: 'Commencer' }).click();
    await page.getByRole('button', { name: 'Continuer', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Comptes' })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

// Noms acceptés (anti DNS rebinding) : ajout, retrait, nom invalide refusé ; audit bureau et téléphone, thèmes sombre et clair.
for (const [width, theme] of [[1280, 'noyau'], [1280, 'light'], [390, 'noyau'], [390, 'light']]) {
  test(`accès extérieur : noms acceptés à ${width} px (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/e2e/setup-guide.html?theme=${theme}`);
    await page.getByRole('button', { name: 'Commencer' }).click();
    await page.getByRole('button', { name: 'Continuer' }).click();
    await page.getByRole('button', { name: 'Continuer' }).click();
    await page.getByRole('radio', { name: /Mon propre VPN ou tunnel/ }).click();
    const hosts = page.getByRole('region', { name: 'Noms acceptés' });
    await expect(hosts).toContainText('*.ts.net');
    await hosts.getByRole('textbox', { name: 'Nom à accepter' }).fill('pas un nom!');
    await hosts.getByRole('button', { name: 'Ajouter' }).click();
    await expect(hosts.getByRole('alert')).toContainText("Nom d'hôte invalide");
    await hosts.getByRole('textbox', { name: 'Nom à accepter' }).fill('noyau.maison.example');
    await hosts.getByRole('button', { name: 'Ajouter' }).click();
    await expect(hosts.locator('.xp-host-list code')).toHaveText(['noyau.maison.example']);
    await hosts.getByRole('textbox', { name: 'Nom à accepter' }).fill('*.vpn.example');
    await hosts.getByRole('button', { name: 'Ajouter' }).click();
    await expect(hosts.locator('.xp-host-list code')).toHaveText(['noyau.maison.example', '*.vpn.example']);
    await expect(hosts.getByRole('alert')).toHaveCount(0);
    expect(await auditUi(page, { scope: '.xp-hosts' })).toEqual([]);
    await hosts.screenshot({ path: `test-results/xp-hosts-${width}-${theme}.png` });
    await hosts.getByRole('button', { name: 'Retirer noyau.maison.example' }).click();
    await expect(hosts.locator('.xp-host-list code')).toHaveText(['*.vpn.example']);
    const calls = await page.evaluate(() => window.calls);
    expect(calls).toContainEqual(['/api/exposure/hosts', 'PUT', { allowedHosts: ['noyau.maison.example', '*.vpn.example'] }]);
  });
}
