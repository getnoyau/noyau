// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from '@playwright/test';
import { mockApi } from './helpers/api-mock.mjs';
test.use({serviceWorkers:'block',locale:'fr-FR'});
for (const [name,viewport] of [['desktop',{width:1400,height:900}],['mobile',{width:393,height:852}]]) {
 test(`project files button is visible in the agent view on ${name}`, async ({page}) => {
  await page.setViewportSize(viewport);
  const projects=[{id:'project-demo-abcdef',name:'Atlas',rootPath:'/project',canEdit:true}];
  const sessions=[{id:'noyau-codex-demo',name:'Marketing',assistant:'codex',projectId:projects[0].id,project:{name:'Atlas'},managed:true,canEdit:true,cwd:'/project',agentStatus:{state:'available',label:'Disponible'},usage:{contextPercent:70}}];
  await mockApi(page,{sessions,projects,respond:(path)=>{
   if(path==='/api/todos')return {todos:[],folders:[],columns:[]};
   if(path==='/api/modules')return {modules:[],proposals:[]};
   if(path.endsWith('/conversation'))return {available:true,messages:[]};
  }});
  await page.goto('/');
  await page.locator(':is(.mobile-home-agents, .sidebar) :text("Marketing"):visible').first().click();
  await page.locator('.terminal-toolbar').waitFor();
  // Phone: direct shortcut in the thread header; otherwise in the « Actions du fil » menu.
  const direct=page.locator('.ny-thread-files[data-tour="files"]:visible');
  const more=page.locator('.terminal-toolbar').getByRole('button',{name:'Actions du fil'});
  if(!(await direct.count()) && await more.isVisible())await more.click();
  const button=(await direct.count())?direct.first():page.getByRole('button',{name:/Fichiers du projet|Project files/});
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.getByRole('dialog',{name:/Fichiers du projet|Project files/})).toBeVisible();
 });
}
