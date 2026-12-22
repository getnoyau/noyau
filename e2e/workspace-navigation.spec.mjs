// SPDX-License-Identifier: AGPL-3.0-only
import {test,expect} from '@playwright/test';
test.use({viewport:{width:393,height:852}});
test('mobile navigation: thread list, projects and more sheets, bar hidden in a thread', async ({page}) => {
 await page.route('**/api/agents/archives', (route) => route.fulfill({json:{archives:[]}}));
 await page.goto('/e2e/workspace-navigation.html');
 const dock=page.getByRole('navigation',{name:'Navigation principale'});
 await expect(dock).toHaveClass(/in-thread/); // thread a1 open: the bottom bar hides
 await page.evaluate(() => window.dispatchEvent(new Event('noyau:choose-agent')));
 await expect(page.getByRole('heading',{name:'Agents',exact:true})).toBeVisible();
 await page.getByLabel('Rechercher un fil').fill('Design');
 await expect(page.locator('.ny-m-thread',{hasText:'Marketing'})).toHaveCount(0);
 await page.locator('.ny-m-thread',{hasText:'Design'}).click();
 await expect(page.locator('output')).toHaveText('a2');
 await page.evaluate(() => window.dispatchEvent(new Event('noyau:choose-project')));
 await page.getByRole('dialog',{name:'Projets'}).getByRole('button',{name:/Atlas/}).click();
 await expect(page.locator('output')).toHaveText('project:p1');
 await expect(dock).toBeVisible();
 await dock.locator('[data-tab="space"]').click(); await page.locator('.ny-space').getByRole('button',{name:'Réglages'}).click(); await expect(page.locator('output')).toHaveText('settings');
 await page.goBack(); await page.locator('.ny-space [data-tile="todos"]').click(); await expect(page.locator('output')).toHaveText('todos');
 await dock.getByRole('button',{name:/^Agents/}).click(); await expect(page.getByRole('heading',{name:'Agents',exact:true})).toBeVisible();
 await page.locator('.ny-m-thread',{hasText:'Marketing'}).first().click(); await expect(page.locator('output')).toHaveText('a1');
 await page.goBack(); await expect(page.getByRole('heading',{name:'Agents',exact:true})).toBeVisible(); // back: thread closed, list restored
});
