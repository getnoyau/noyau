// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from '@playwright/test';
test.use({viewport:{width:1280,height:900},serviceWorkers:'block',locale:'fr-FR'});
// Membres disponibles : un agent au travail part dans la voie « Au travail », hors du projet.
// Une équipe dans un projet replié : ses membres doivent garder le style des lignes d'agent, pas celui d'un bouton brut.
test('team members in the sidebar project list keep the agent row style', async ({page}) => {
 const profile={id:'owner',name:'Alex',theme:'noyau',primary:true,hasPassword:true};
 const projects=[{id:'project-demo-abcdef',name:'Atlas',rootPath:'/project',canEdit:true}];
 const member=(id,name,state)=>({id,name,assistant:'claude',projectId:projects[0].id,project:{name:'Atlas'},managed:true,agentStatus:{state,label:state},canEdit:true});
 const sessions=[member('noyau-claude-a','Critique·UX','available'),member('noyau-claude-b','Critique·Perf','available'),member('noyau-claude-c','Solo','available')];
 await page.route('**/api/**',async(route)=>{const path=new URL(route.request().url()).pathname; let body={};let status=200;
  if(path==='/api/auth/session')body={authenticated:true,profile}; else if(path==='/api/profiles')body={profiles:[profile],activeProfileId:profile.id}; else if(path==='/api/sessions')body={sessions,quotas:{},assistants:{}}; else if(path==='/api/projects')body={projects}; else if(path==='/api/system/power')body={sleeping:false}; else if(path==='/api/system/resources'){status=503;body={error:'Indisponible'};}
  await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});});
 await page.goto('/');
 const group=page.locator('.sidebar-agent-group').first();
 await expect(group).toBeVisible();
 if(!(await group.evaluate((el)=>el.open))) await group.locator('summary').click();
 const team=group.locator('.sidebar-team');
 await expect(team).toHaveCount(1);
 const reference=await group.locator('.sidebar-group-items > .ny-thread-row > button.ny-thread').first().evaluate((el)=>{const s=getComputedStyle(el);return {display:s.display,bg:s.backgroundColor,border:s.borderTopWidth};});
 for(const button of await team.locator('.sidebar-team-members > .ny-thread-row > button.ny-thread').all()){
  const box=await button.boundingBox(); expect(box.height).toBeLessThan(48);
  const style=await button.evaluate((el)=>{const s=getComputedStyle(el);return {display:s.display,bg:s.backgroundColor,border:s.borderTopWidth};});
  expect(style).toEqual(reference);
 }
});

// Un projet à un seul agent garde son en-tête : l'agent a exactement la ligne des agents des autres projets.
test('a project with a single agent shows a regular project row and agent row', async ({page}) => {
 const profile={id:'owner',name:'Alex',theme:'noyau',primary:true,hasPassword:true};
 const projects=[{id:'project-solo-abcdef',name:'Orbit',rootPath:'/a',canEdit:true},{id:'project-duo-abcdef',name:'Atlas',rootPath:'/b',canEdit:true}];
 const agent=(id,name,p)=>({id,name,assistant:'claude',projectId:p.id,project:{name:p.name},managed:true,agentStatus:{state:'available',label:'Disponible'},canEdit:true});
 const sessions=[agent('noyau-claude-s','Seul',projects[0]),agent('noyau-claude-a','Un',projects[1]),agent('noyau-claude-b','Deux',projects[1])];
 await page.route('**/api/**',async(route)=>{const path=new URL(route.request().url()).pathname; let body={};let status=200;
  if(path==='/api/auth/session')body={authenticated:true,profile}; else if(path==='/api/profiles')body={profiles:[profile],activeProfileId:profile.id}; else if(path==='/api/sessions')body={sessions,quotas:{},assistants:{}}; else if(path==='/api/projects')body={projects}; else if(path==='/api/system/power')body={sleeping:false}; else if(path==='/api/system/resources'){status=503;body={error:'Indisponible'};}
  await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});});
 await page.goto('/');
 const groups=page.locator('.sidebar-agent-group');
 await expect(groups).toHaveCount(2);
 await expect(page.locator('.sidebar-single-agent')).toHaveCount(0);
 for(const g of await groups.all()) if(!(await g.evaluate((el)=>el.open))) await g.locator('summary').click();
 const rows=page.locator('.sidebar-group-items > .ny-thread-row > button.ny-thread');
 await expect(rows).toHaveCount(3);
 const sizes=await rows.evaluateAll((els)=>els.map((el)=>[Math.round(el.getBoundingClientRect().height),Math.round(el.getBoundingClientRect().left)]));
 expect(new Set(sizes.map((s)=>s.join())).size).toBe(1);
});
