// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from '@playwright/test';
import { auditUi } from './ui-audit.mjs';

test.use({ serviceWorkers: 'block', locale: 'fr-FR' });

// Réglages > Comportement des agents: one switch per row, threshold only when forced compaction is on, locked for members.
async function mock(page, { theme = 'noyau', admin = true } = {}) {
  const profile = { id: 'owner', name: 'Test', theme, primary: admin, hasPassword: true };
  const state = { compact: { enabled: false, thresholdTokens: 200000, admin }, terse: { enabled: false, admin }, puts: [] };
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let body = {};
    if (path === '/api/auth/session') body = { authenticated: true, profile };
    else if (path === '/api/profiles') body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === '/api/sessions') body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === '/api/projects') body = { projects: [] };
    else if (path === '/api/config/core-agent') body = { enabled: true, admin, agent: { name: 'Noyau' } };
    else if (path === '/api/config/context-compact') {
      if (request.method() === 'PUT') { const change = request.postDataJSON(); state.puts.push(change); state.compact = { ...state.compact, ...change }; body = { enabled: state.compact.enabled, thresholdTokens: state.compact.thresholdTokens }; }
      else body = state.compact;
    } else if (path === '/api/config/terse-replies') {
      if (request.method() === 'PUT') { state.terse = { ...state.terse, ...request.postDataJSON() }; body = { enabled: state.terse.enabled }; }
      else body = state.terse;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return state;
}

async function openAgents(page) {
  await page.goto('/?view=settings');
  await expect(page.locator('.settings-page')).toBeVisible();
  if (page.viewportSize().width < 760) await page.locator('.ny-m-settings-row[data-section="agents"]').click();
  else await page.getByRole('navigation', { name: 'Sections des réglages' }).getByRole('button', { name: 'Comportement des agents', exact: true }).click();
  const section = page.locator('#reglages-agents');
  await expect(section).toBeVisible();
  return section;
}

for (const theme of ['noyau', 'light']) for (const width of [1280, 390]) {
  test(`comportement des agents · ${theme} · ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await mock(page, { theme });
    const section = await openAgents(page);
    const compact = section.getByRole('switch', { name: 'Compactage forcé par Noyau' });
    await expect(compact).toHaveAttribute('aria-checked', 'false');
    await expect(section.getByText('Désactivé : chaque moteur compacte de lui-même')).toBeVisible();
    await expect(section.getByRole('spinbutton', { name: 'Seuil en milliers de jetons' })).toHaveCount(0);
    await expect(section.getByRole('switch', { name: 'Réponses courtes des agents' })).toBeVisible();
    await expect(section.locator('input[type="checkbox"]')).toHaveCount(0);
    expect(await auditUi(page, { scope: '#reglages-agents' })).toEqual([]);

    await compact.click();
    await expect(compact).toHaveAttribute('aria-checked', 'true');
    const threshold = section.getByRole('spinbutton', { name: 'Seuil en milliers de jetons' });
    await expect(threshold).toHaveValue('200');
    await threshold.fill('300');
    await threshold.press('Enter');
    await expect.poll(() => state.puts.at(-1)).toEqual({ thresholdTokens: 300000 });
    await expect(compact).toBeEnabled();
    expect(await auditUi(page, { scope: '#reglages-agents' })).toEqual([]);
  });
}

test('un membre voit les réglages des agents sans pouvoir les changer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mock(page, { admin: false });
  const section = await openAgents(page);
  await expect(section.getByRole('switch', { name: 'Compactage forcé par Noyau' })).toBeDisabled();
  await expect(section.getByRole('switch', { name: 'Réponses courtes des agents' })).toBeDisabled();
  await expect(section.getByText('Réglé par un administrateur.').first()).toBeVisible();
});
