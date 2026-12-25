// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from '@playwright/test';
import { auditUi } from './ui-audit.mjs';
import { shotPath } from './helpers/shots.mjs';

test.use({ serviceWorkers: 'block', locale: 'fr-FR' });

// Settings > Agent behaviour: one switch per row, threshold only when forced compaction is on, locked for members.
async function mock(page, { theme = 'noyau', admin = true } = {}) {
  const profile = { id: 'owner', name: 'Test', theme, primary: admin, hasPassword: true };
  const state = { compact: { enabled: false, thresholdTokens: 200000, admin }, terse: { enabled: false, admin }, memory: { level: 'balanced', admin }, puts: [] };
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
    } else if (path === '/api/config/memory-level') {
      if (request.method() === 'PUT') { state.puts.push(request.postDataJSON()); state.memory = { ...state.memory, ...request.postDataJSON() }; }
      body = state.memory;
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
  test(`agent behavior · ${theme} · ${width} px`, async ({ page }) => {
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

test('a member sees the agent settings without being able to change them', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mock(page, { admin: false });
  const section = await openAgents(page);
  await expect(section.getByRole('switch', { name: 'Compactage forcé par Noyau' })).toBeDisabled();
  await expect(section.getByRole('slider')).toBeDisabled();
  await expect(section.getByRole('switch', { name: 'Réponses courtes des agents' })).toBeDisabled();
  await expect(section.getByText('Réglé par un administrateur.').first()).toBeVisible();
});

test('memory slider: a choice made while the previous one is being saved is not lost', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const state = await mock(page);
  const held = [];
  await page.route('**/api/config/memory-level', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    await new Promise((resolve) => held.push(resolve));
    return route.fallback();
  });
  const section = await openAgents(page);
  const slider = section.locator('.setting-memory').getByRole('slider');
  await expect(slider).toHaveValue('2');
  const answer = async () => { const done = page.waitForResponse('**/api/config/memory-level'); held.shift()(); await (await done).finished(); };
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => held.length).toBe(1);

  // The answer comes between the press and the release of the next key.
  await page.keyboard.down('Home');
  await expect(slider).toHaveValue('0');
  await answer();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await expect(slider).toHaveValue('0');
  await page.keyboard.up('Home');
  await expect.poll(() => held.length).toBe(1);

  // Back to the level saved before, while the last one is still on its way: it is sent too.
  for (let step = 0; step < 3; step += 1) await page.keyboard.down('ArrowRight');
  await page.keyboard.up('ArrowRight');
  await expect.poll(() => held.length).toBe(2);
  await answer();
  await answer();
  await expect.poll(() => state.puts.map((put) => put.level)).toEqual(['rich', 'saver', 'rich']);
  await expect(slider).toHaveValue('3');
});

for (const theme of ['noyau', 'light']) for (const width of [1280, 390]) {
  test(`memory slider · ${theme} · ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await mock(page, { theme });
    const section = await openAgents(page);
    const row = section.locator('.setting-memory');
    const slider = row.getByRole('slider');
    await expect(slider).toHaveValue('2');
    const height = (await row.boundingBox()).height;
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveValue('3');
    await expect.poll(() => state.puts.at(-1)).toEqual({ level: 'rich' });
    await page.keyboard.press('Home');
    await expect.poll(() => state.puts.at(-1)).toEqual({ level: 'saver' });
    expect((await row.boundingBox()).height).toBe(height);
    expect(await auditUi(page, { scope: '#reglages-agents' })).toEqual([]);
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shotPath(`memory-level-${width}-${theme}.png`) });
  });
}
