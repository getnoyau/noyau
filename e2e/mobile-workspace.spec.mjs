// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from '@playwright/test';
test.use({viewport:{width:393,height:852},serviceWorkers:'block',locale:'fr-FR'});
test('mobile home, project modules and task zones use the bottom navigation', async ({page}) => {
 const profile={id:'owner',name:'Alex',theme:'noyau',primary:true,hasPassword:true};
 const projects=[{id:'project-demo-abcdef',name:'Atlas',rootPath:'/project',canEdit:true}];
 const sessions=[{id:'noyau-codex-demo',name:'Marketing',assistant:'codex',projectId:projects[0].id,project:{name:'Atlas'},managed:true,agentStatus:{state:'working',label:'Travail'},usage:{contextPercent:70},canEdit:true}];
 const columns=[{id:'todo',name:'À faire',kind:'todo',enabled:true},{id:'review',name:'À tester',kind:'review',enabled:true},{id:'done',name:'Terminé',kind:'done',enabled:true}];
 const todos=[{id:'todo-000001',text:'Préparer le planning',status:'todo',folderId:'root',comments:[]},{id:'todo-000002',text:'Vérifier le module',status:'review',folderId:'root',comments:[]}];
 await page.route('**/api/**',async(route)=>{const path=new URL(route.request().url()).pathname; let body={};let status=200;
 if(path==='/api/auth/session')body={authenticated:true,profile}; else if(path==='/api/profiles')body={profiles:[profile],activeProfileId:profile.id}; else if(path==='/api/sessions')body={sessions,quotas:{},assistants:{}}; else if(path==='/api/projects')body={projects}; else if(path==='/api/modules')body={modules:[{id:'mod-demo',projectId:projects[0].id,name:'Module test',description:'Connecteur local',glyph:'M',environment:'development',enabled:true}],proposals:[]}; else if(path==='/api/todos')body={todos,folders:[{id:'root',name:'Sans dossier'}],columns}; else if(path==='/api/system/power')body={sleeping:false}; else if(path==='/api/system/resources'){status=503;body={error:'Indisponible'};}
 await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});});
 await page.goto('/'); await expect(page.getByRole('heading',{name:/Bonjour|Bonsoir|Bon après-midi/}).first()).toBeVisible();
 await expect(page.locator('.sidebar')).toBeHidden(); await expect(page.locator('.topbar')).toBeHidden();
 await expect(page.locator('.mobile-home-agents').getByText('Marketing')).toBeVisible();
 await page.locator('.ny-pill-bar [data-tab="space"]').click(); await page.locator('.ny-space [data-tile="projects"]').click();
 await expect(page.locator('.project-card')).toHaveCount(1); await expect(page.locator('.project-card').getByText('Atlas').first()).toBeVisible();
 await page.getByRole('button',{name:/^A Atlas/}).click();
 const tabs=page.getByRole('navigation',{name:'Sections de Atlas'}); await tabs.getByRole('button',{name:'Modules'}).click(); await expect(page.getByText('Module test')).toBeVisible();
 await tabs.getByRole('button',{name:'Agents'}).click(); await expect(page.locator('.project-agents').getByText('Marketing')).toBeVisible();
 await tabs.getByRole('button',{name:'Fichiers'}).click(); await expect(page.locator('.project-files')).toBeVisible();
 await page.getByRole('button',{name:'Changer de projet'}).click(); await expect(page.getByRole('dialog',{name:'Projets'})).toBeVisible(); await page.getByRole('dialog',{name:'Projets'}).getByRole('button',{name:'Fermer'}).click();
 await page.locator('.ny-pill-bar [data-tab="space"]').click(); await page.locator('.ny-space [data-tile="todos"]').click(); await page.getByRole('button',{name:/Toutes les tâches/}).first().click();
 await expect(page.getByRole('navigation',{name:'Zones des tâches'})).toBeVisible(); await expect(page.locator('.todo-text-preview',{hasText:'Préparer le planning'})).toBeVisible();
 await page.getByRole('navigation',{name:'Zones des tâches'}).getByRole('button',{name:/À tester/}).click(); await expect(page.locator('.todo-text-preview',{hasText:'Vérifier le module'})).toBeVisible(); await expect(page.locator('.todo-text-preview',{hasText:'Préparer le planning'})).toBeHidden();
});
