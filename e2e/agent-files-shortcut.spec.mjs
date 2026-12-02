// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from '@playwright/test';
test.use({serviceWorkers:'block',locale:'fr-FR'});
for (const [name,viewport] of [['desktop',{width:1400,height:900}],['mobile',{width:393,height:852}]]) {
 test(`project files button is visible in the agent view on ${name}`, async ({page}) => {
  await page.setViewportSize(viewport);
  const profile={id:'owner',name:'Alex',theme:'noyau',primary:true,hasPassword:true};
  const projects=[{id:'project-demo-abcdef',name:'Atlas',rootPath:'/project',canEdit:true}];
  const sessions=[{id:'noyau-codex-demo',name:'Marketing',assistant:'codex',projectId:projects[0].id,project:{name:'Atlas'},managed:true,canEdit:true,cwd:'/project',agentStatus:{state:'available',label:'Disponible'},usage:{contextPercent:70}}];
  await page.route('**/api/**',async(route)=>{
   const path=new URL(route.request().url()).pathname; let body={};
   if(path==='/api/auth/session')body={authenticated:true,profile};
   else if(path==='/api/profiles')body={profiles:[profile],activeProfileId:profile.id};
   else if(path==='/api/sessions')body={sessions,quotas:{},assistants:{}};
   else if(path==='/api/projects')body={projects};
   else if(path==='/api/todos')body={todos:[],folders:[],columns:[]};
   else if(path==='/api/modules')body={modules:[],proposals:[]};
   else if(path.endsWith('/conversation'))body={available:true,messages:[]};
   await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  });
  await page.goto('/');
  await page.locator(':is(.mobile-home-agents, .sidebar) :text("Marketing"):visible').first().click();
  await page.locator('.terminal-toolbar').waitFor();
  // Téléphone : raccourci direct dans l'en-tête du fil ; sinon dans le menu « Actions du fil ».
  const direct=page.locator('.ny-thread-files:visible');
  const more=page.locator('.terminal-toolbar').getByRole('button',{name:'Actions du fil'});
  if(!(await direct.count()) && await more.isVisible())await more.click();
  const button=(await direct.count())?direct.first():page.getByRole('button',{name:/Fichiers du projet|Project files/});
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.getByRole('dialog',{name:/Fichiers du projet|Project files/})).toBeVisible();
 });
}
