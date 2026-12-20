// SPDX-License-Identifier: AGPL-3.0-only
import { seedStorage } from "./helpers/storage.mjs";
import { test, expect } from '@playwright/test';
test.use({ serviceWorkers: 'block', locale: 'fr-FR' });

// One section per page: sidebar on desktop, list then sub-page on phone.
async function openSection(page, id, title) {
  const width = page.viewportSize().width;
  if (width < 760) {
    const back = page.locator('.ny-m-settings-back');
    if (await back.isVisible()) await back.click();
    await page.locator(`.ny-m-settings-row[data-section="${id}"]`).click();
  } else {
    await page.getByRole('navigation', { name: 'Sections des réglages' }).getByRole('button', { name: title, exact: true }).click();
  }
  await expect(page.locator(`#reglages-${id}`)).toBeVisible();
}

async function checkAligned(page) {
  const failures = await page.locator('.settings-list').evaluateAll(roots => roots.flatMap(root => {
    const bounds = root.getBoundingClientRect();
    if (!bounds.width) return [];
    return [...root.querySelectorAll('article, article button, article select, article input, article label')].filter(el => {
      const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
      return r.width && r.height && s.visibility !== 'hidden' && (r.left < bounds.left - 1 || r.right > bounds.right + 1);
    }).map(el => `${el.tagName}.${el.className}: ${Math.round(el.getBoundingClientRect().left)}..${Math.round(el.getBoundingClientRect().right)} / ${Math.round(bounds.left)}..${Math.round(bounds.right)}`);
  }));
  expect(failures).toEqual([]);
  const overlap = await page.locator('.settings-list > article').evaluateAll(rows => rows.flatMap(row => {
    const children = [...row.children].filter(el => el.getBoundingClientRect().width && el.getBoundingClientRect().height);
    return children.flatMap((a, i) => children.slice(i + 1).filter(b => {
      const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
      return Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1;
    }).map(b => `${a.className} / ${b.className}`));
  }));
  expect(overlap).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const width of [320, 393, 768, 1440]) test(`Settings stay aligned at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const profile = { id: 'owner', name: 'Test', theme: 'noyau', primary: true, hasPassword: true };
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    if (path === '/api/auth/session') body = { authenticated: true, profile };
    else if (path === '/api/profiles') body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === '/api/sessions') body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === '/api/projects') body = { projects: [] };
    else if (path === '/api/config/context-compact') body = { enabled: true, thresholdTokens: 150000 };
    else if (path === '/api/mobile/releases') body = { android: { version: '1', kind: 'debug', filename: 'test.apk' }, ios: null };
    else if (path === '/api/engines') body = { engines: [{ engine: 'codex', label: 'Codex', installed: '1.0', available: true, latest: '2.0', outdatedAgents: 2 }] };
    else if (path === '/api/claude-accounts') body = { accounts: [{ id: 'test', name: 'Compte de test', connected: false }, { id: 'test2', name: 'Second compte', connected: true }] };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/?view=settings');
  await expect(page.locator('.settings-page')).toBeVisible();
  await openSection(page, 'agents', 'Comportement des agents');
  await expect(page.getByText('Compactage forcé par Noyau', { exact: true })).toBeVisible();
  await checkAligned(page);
  await openSection(page, 'moteurs', 'Comptes et moteurs');
  await expect(page.getByText('Accounts', { exact: true })).toBeVisible();
  await expect(page.getByText('Compte de test', { exact: true })).toBeVisible();
  await expect(page.getByText('Second compte', { exact: true })).toBeVisible();
  await expect(page.getByText('Connexion à terminer')).toBeVisible();
  await expect(page.getByText('Connecté', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add an account to Claude' }).click();
  const input = page.getByRole('textbox', { name: 'Nom du compte Claude' });
  await expect(input).toBeVisible();
  await expect(input).toHaveCSS('border-radius', '8px');
  await checkAligned(page);
  await openSection(page, 'appareil', 'Cet appareil');
  await expect(page.locator('.mobile-release-row').first()).toBeVisible();
  const downloadRects = await page.locator('.mobile-release-row').evaluateAll(rows => rows.map(row => {
    // Published build: a download button; unpublished: a "Not published" badge. Both end on the same right edge.
    const r = row.querySelector('a.button, button, .setting-muted').getBoundingClientRect();
    return { right: r.right };
  }));
  expect(Math.abs(downloadRects[0].right - downloadRects[1].right)).toBeLessThan(1);
  await checkAligned(page);
  for (const [id, title] of [['general', 'Général'], ['notifications', 'Notifications'], ['machine', 'Machine']]) {
    await openSection(page, id, title);
    await checkAligned(page);
  }
});

test('renaming and removing a profile updates the data immediately', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await seedStorage(page);
  const profile = { id: 'owner', name: 'Test', primary: true, theme: 'noyau', hasPassword: true };
  let accounts = [{ id: 'test', name: 'Ancien', connected: true }], refreshes = 0;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname, method = route.request().method();
    let body = {};
    if (path === '/api/auth/session') body = { authenticated: true, profile };
    else if (path === '/api/profiles') body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === '/api/sessions') { refreshes++; body = { sessions: [], quotas: {}, assistants: {} }; }
    else if (path === '/api/projects') body = { projects: [] };
    else if (path === '/api/claude-accounts') body = { accounts };
    else if (path === '/api/claude-accounts/test' && method === 'PATCH') { accounts[0].name = route.request().postDataJSON().name; body = { account: accounts[0] }; }
    else if (path === '/api/claude-accounts/test' && method === 'DELETE') { accounts = []; body = { ok: true }; }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('/?view=settings&section=moteurs');
  const card = page.locator('.claude-accounts-settings');
  await expect(card.getByText('Ancien', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Modifier' }).click();
  await card.getByRole('textbox', { name: 'Nom du compte Claude' }).last().fill('Nouveau');
  const before = refreshes;
  await card.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(card.getByText('Nouveau', { exact: true })).toBeVisible();
  await expect.poll(() => refreshes).toBeGreaterThan(before);
  await card.getByRole('button', { name: 'Remove the account Nouveau' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Retirer' }).click();
  await expect(card.getByText('Aucun compte supplémentaire ajouté.')).toBeVisible();
});
