// SPDX-License-Identifier: AGPL-3.0-only
import { shotPath } from "./helpers/shots.mjs";
import {test,expect} from '@playwright/test';
test.use({locale:'fr-FR'});
test('script editor: Notion-like tables and full-width fullscreen',async ({page})=>{
  await page.setViewportSize({width:1600,height:900});
  await page.goto('/e2e/rich-script.html');
  const editor=page.locator('.rs-editor');
  await editor.click();await page.keyboard.press('End');
  await page.getByRole('button',{name:'Tableau'}).click();
  await expect(editor.locator('table tr')).toHaveCount(3);
  await expect(editor.locator('table tr').first().locator('td')).toHaveCount(3);
  await editor.locator('td').first().click();
  await page.keyboard.type('Plan');await page.keyboard.press('Tab');await page.keyboard.type('Voix off');
  await page.getByRole('button',{name:'+ Colonne'}).click();
  await expect(editor.locator('table tr').first().locator('td')).toHaveCount(4);
  await page.getByRole('button',{name:'+ Ligne'}).click();
  await expect(editor.locator('table tr')).toHaveCount(4);
  await page.getByRole('button',{name:'− Ligne'}).click();
  await expect(editor.locator('table tr')).toHaveCount(3);
  await editor.locator('td').last().click();await page.keyboard.press('Tab');
  await expect(editor.locator('table tr')).toHaveCount(4);
  await editor.blur?.();await page.locator('.tracker-script-bar strong').click();
  await expect.poll(()=>page.evaluate(()=>window.saved.at(-1)||'')).toContain('<td>Plan</td><td>Voix off</td>');
  await page.getByRole('button',{name:'Plein écran'}).click();
  await expect.poll(()=>editor.evaluate((el)=>el.getBoundingClientRect().width/el.closest('.tracker-script').getBoundingClientRect().width)).toBeGreaterThan(0.9);
  await page.screenshot({ path: shotPath("rich-script-full.png") });
});
