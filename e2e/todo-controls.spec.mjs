// SPDX-License-Identifier: AGPL-3.0-only
import {test,expect} from '@playwright/test';
test('mobile task controls are compact and options still work',async ({page})=>{
 await page.setViewportSize({width:390,height:844});await page.goto('/e2e/todo-controls.html');
 await expect(page.getByText('Kanban')).toBeVisible(); await expect(page.getByText('Priorité')).not.toBeVisible();
 await page.getByText('Options').click();await expect(page.getByText('Priorité')).toBeVisible();await expect(page.getByText('Agenda')).toBeVisible();
 await page.getByRole('switch').click();await expect(page.getByRole('switch')).toHaveAttribute('aria-checked','true');
 await expect(page.locator('body')).toHaveJSProperty('scrollWidth',390);
});
