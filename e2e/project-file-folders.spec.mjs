// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from '@playwright/test';
test.use({viewport:{width:393,height:852},serviceWorkers:'block',locale:'fr-FR'});
// Virtual folders of shared files: creation, opening, filing a file, back to the root.
test('shared files can be grouped into folders', async ({page}) => {
 const profile={id:'owner',name:'Alex',theme:'noyau',primary:true,hasPassword:true};
 const projects=[{id:'project-demo-abcdef',name:'Orbit',rootPath:'/project',canEdit:true}];
 const state={folders:[],files:[{name:'demo.mp4',size:2048,updatedAt:'2026-11-22T10:00:00.000Z',extension:'.mp4',folder:null},{name:'notes.pdf',size:1024,updatedAt:'2026-11-22T09:00:00.000Z',extension:'.pdf',folder:null}]};
 const base='/api/projects/project-demo-abcdef/files';
 await page.route('**/api/**',async(route)=>{const request=route.request();const path=decodeURIComponent(new URL(request.url()).pathname); let body={};let status=200;
  if(path==='/api/auth/session')body={authenticated:true,profile}; else if(path==='/api/profiles')body={profiles:[profile],activeProfileId:profile.id}; else if(path==='/api/sessions')body={sessions:[],quotas:{},assistants:{}}; else if(path==='/api/projects')body={projects}; else if(path==='/api/system/power')body={sleeping:false}; else if(path==='/api/system/resources'){status=503;body={error:'Indisponible'};}
  else if(path===base)body=state;
  else if(path===`${base}/folders`&&request.method()==='POST'){const name=request.postDataJSON().name.trim();state.folders.push(name);body={folder:name};}
  else if(path===`${base}/move`){const {filename,folder}=request.postDataJSON();state.files.find((f)=>f.name===filename).folder=folder;body={ok:true};}
  await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});});
 await page.goto('/');
 { await page.locator('.ny-pill-bar [data-tab="space"]').click(); await page.locator('.ny-space [data-tile="projects"]').click(); await page.locator('.project-card').filter({ hasText: 'Orbit' }).locator('button:not([aria-label^="Déplacer"])').first().click(); }
 await page.getByRole('navigation',{name:'Sections de Orbit'}).getByRole('button',{name:'Fichiers'}).click();
 const list=page.locator('.project-files-list');
 await expect(list.locator('.project-file-item')).toHaveCount(2);
 await expect(page.locator('.pf-title')).toContainText('2 fichiers');
 await page.getByRole('button',{name:"Plus d'actions sur les fichiers"}).click();
 await page.getByRole('menuitem',{name:'Nouveau dossier'}).click();
 await page.getByRole('textbox',{name:'Nom du nouveau dossier'}).fill('Screenshots & vidéos');
 await page.getByRole('button',{name:'Créer',exact:true}).click();
 const folder=list.locator('.project-folder-item');
 await expect(folder).toContainText('Screenshots & vidéos');
 await expect(folder).toContainText('0 fichier');
 // Filing through the selection: the row no longer has a dropdown that breaks the alignment.
 await page.getByRole('button',{name:'Sélectionner',exact:true}).click();
 await list.locator('.project-file-item',{hasText:'demo.mp4'}).locator('.project-file-name').click();
 await page.getByRole('button',{name:'Ranger dans un dossier'}).click();
 await page.getByRole('option',{name:'Screenshots & vidéos'}).click();
 await expect(folder).toContainText('1 fichier');
 await expect(list.locator('.project-file-item',{hasText:'demo.mp4'})).toHaveCount(0);
 await folder.locator('.project-file-name').click();
 await expect(page.locator('.project-folder-back')).toBeVisible();
 await expect(list.locator('.project-file-item',{hasText:'demo.mp4'})).toBeVisible();
 await expect(list.locator('.project-file-item',{hasText:'notes.pdf'})).toHaveCount(0);
 await page.locator('.project-folder-back').click();
 await expect(list.locator('.project-file-item',{hasText:'notes.pdf'})).toBeVisible();
});
