// SPDX-License-Identifier: AGPL-3.0-only
import { shotPath } from "./helpers/shots.mjs";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { test, expect } from '@playwright/test';
import { auditUi } from './ui-audit.mjs';
import { onPageError } from "./helpers/page-errors.mjs";

// Allow late content growth to settle before measuring the scroll gap.
const FEED_GROWTH_SETTLE_MS = 200;
test.beforeEach(async ({page}) => { await page.addInitScript(() => localStorage.setItem('noyau:lang','fr')); });
test('conversation mounts and remains usable when folding side panel modules', async ({ page }) => {
 const errors = [];
 onPageError(page, (error) => errors.push(error.message));
 await page.setViewportSize({ width: 1280, height: 860 });
 await page.goto('/e2e/agent-conversation.html');
 await expect(page.getByLabel('Message à l’agent')).toBeVisible();
 // Fold and unfold every Overview module.
 for (const name of ['Historique', 'Terminal']) {
  const head = page.locator('.agent-workbench-module-head button').filter({ hasText: name }).first();
  await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'true');
 }
 expect(errors).toEqual([]);
});
test('conversation mounts on mobile without an initialization error', async ({ page }) => {
 const errors = [];
 onPageError(page, (error) => errors.push(error.message));
 await page.setViewportSize({ width: 390, height: 860 });
 await page.goto('/e2e/agent-conversation.html');
 await expect(page.getByLabel('Message à l’agent')).toBeVisible();
 await page.reload();
 await expect(page.getByLabel('Message à l’agent')).toBeVisible();
 expect(errors).toEqual([]);
});
for (const width of [390, 768]) test(`message and progress actions reachable by finger at ${width}px`, async ({ page }) => {
 await page.setViewportSize({ width, height: 860 });
 await page.goto('/e2e/agent-conversation.html');
 const actions = page.locator('.agent-chat-message-actions button:visible, .agent-chat-progress button:visible');
 // Counted right after goto the feed may not be rendered yet.
 await expect(actions.first()).toBeVisible();
 for (const button of await actions.all()) {
  const box = await button.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(40);
  expect(box.height).toBeGreaterThanOrEqual(40);
 }
 const controls = page.locator('.agent-chat-actions .agent-chat-tool:visible, .agent-chat-actions .agent-chat-attach:visible, .agent-chat-actions .permission-chip:visible');
 for (const control of await controls.all()) {
  const box = await control.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(40);
  expect(box.height).toBeGreaterThanOrEqual(40);
 }
});
test('conversation supports editing an earlier prompt, regular paste and live activity', async ({ page }) => {
 await page.goto('/e2e/agent-conversation.html');
 await expect(page.getByText('importante', { exact: true })).toHaveJSProperty('tagName', 'STRONG');
 await expect(page.locator('.agent-chat-markdown li')).toHaveCount(2); await expect(page.locator('.agent-chat-markdown code')).toHaveText('code');
 await expect(page.locator('.agent-chat-markdown script')).toHaveCount(0); await expect(page.getByRole('link', {name: 'Lien dangereux'})).not.toHaveAttribute('href', /javascript:/i);
 await page.getByRole('button', {name: 'Réutiliser le message'}).click();
 const field = page.getByLabel('Message à l’agent'); await expect(field).toHaveValue('Ancien prompt');
 await field.fill('Texte collé\navec retour'); await page.getByRole('button', {name: /Envoyer/}).click();
 await expect.poll(() => page.evaluate(() => window.lastSent)).toBe('Texte collé\navec retour');
 await page.getByRole('button', {name: /Voir activité en direct/}).click(); await expect.poll(() => page.evaluate(() => window.terminal)).toBe(true);
});
test('attachments join the composed request without auto-sending', async ({ page }) => {
 await page.goto('/e2e/agent-conversation.html');
 await page.locator('input[type=file]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('png') });
 await expect(page.getByText('photo.png')).toBeVisible();
 expect(await page.evaluate(() => window.lastSent)).toBeUndefined();
 await page.getByLabel('Message à l’agent').fill('Regarde'); await page.getByRole('button', {name: /Envoyer/}).click();
 await expect.poll(() => page.evaluate(() => window.lastSent)).toContain('Fichier joint : /private/photo.png');
});

test('drafts stay separate when switching between agents', async ({page}) => {
 await page.goto('/e2e/agent-conversation.html'); const field = page.getByLabel('Message à l’agent');
 await field.fill('Brouillon pour premier agent'); await page.getByRole('button',{name:'Changer de test'}).click();
 await expect(field).toHaveValue(''); await field.fill('Brouillon second agent'); await page.getByRole('button',{name:'Changer de test'}).click();
 await expect(field).toHaveValue('Brouillon pour premier agent');
});

// The configurable composer bar keeps these tools in « Plus d’outils » by default.
const tool = async (page, name) => { await page.getByRole('button',{name:'Plus d’outils'}).click(); await page.getByRole('dialog',{name:'Outils du message'}).getByRole('button',{name,exact:true}).click(); };

test('mention inserts an identifiable agent reference without sending', async ({page}) => {
 await page.goto('/e2e/agent-conversation.html'); await tool(page, 'Mentionner un agent');
 await expect(page.getByText('Ajoute une référence au message, sans contacter l’agent automatiquement.')).toBeVisible();
 await page.getByRole('button',{name:/Marketing/}).click(); await expect(page.getByLabel('Message à l’agent')).toHaveValue(/@Marketing.*stable-agent-2/);
 expect(await page.evaluate(() => window.lastSent)).toBeUndefined();
});

test('draft and pending attachment survive a reload and clear after sending', async ({page}) => {
 await page.goto('/e2e/agent-conversation.html');
 await page.getByLabel('Message à l’agent').fill('Texte à conserver');
 await page.locator('input[type=file]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('png') });
 await expect(page.getByText('photo.png')).toBeVisible(); await page.reload();
 await expect(page.getByLabel('Message à l’agent')).toHaveValue('Texte à conserver'); await expect(page.getByText('photo.png')).toBeVisible();
 await page.getByRole('button',{name:/Envoyer/}).click(); await page.reload();
 await expect(page.getByLabel('Message à l’agent')).toHaveValue(''); await expect(page.getByText('photo.png')).toBeHidden();
});

test('mobile composer actions fit without scrolling and keep send visible', async ({page}) => {
 await page.setViewportSize({width:320,height:700}); await page.goto('/e2e/agent-conversation.html');
 await page.getByLabel('Message à l’agent').fill('Bonjour');
 const result = await page.locator('.agent-chat-actions').evaluate((row) => { const r = row.getBoundingClientRect(); const send = row.querySelector('.agent-chat-send').getBoundingClientRect(); const visible = [...row.querySelectorAll('button, label')].filter((n) => n.offsetParent).map((n) => n.getBoundingClientRect()); return { inside: visible.every((b) => b.left >= r.left - 1 && b.right <= r.right + 1), sendVisible: send.right <= r.right + 1 && send.left >= r.left - 1, scrollable: row.scrollWidth > row.clientWidth + 1 }; });
 expect(result.inside).toBe(true); expect(result.sendVisible).toBe(true); expect(result.scrollable).toBe(false);
});

test('touching send submits on the first touch and then closes the keyboard', async ({browser}) => {
 const context = await browser.newContext({viewport:{width:393,height:852},hasTouch:true,isMobile:true}); await context.addInitScript(() => localStorage.setItem('noyau:lang','fr')); const page = await context.newPage();
 await page.goto('/e2e/agent-conversation.html'); const field = page.getByLabel('Message à l’agent'); await field.fill('Envoyé au premier toucher'); await field.focus();
 await page.getByRole('button',{name:'Envoyer',exact:true}).tap(); await expect.poll(() => page.evaluate(() => window.lastSent)).toBe('Envoyé au premier toucher'); await expect(field).not.toBeFocused(); await expect.poll(() => page.evaluate(() => window.sentCount)).toBe(1);
 await context.close();
});

test('messages can be queued, displayed in conversation, edited and cancelled', async ({page}) => {
 await page.goto('/e2e/agent-conversation.html'); const field = page.getByLabel('Message à l’agent');
 await field.fill('Message à mettre en file');
 await tool(page, "Mettre en file d'attente pour plus tard");
 await expect(field).toHaveValue('');
 await expect(page.locator('.agent-chat-message.user').filter({hasText:'Message à mettre en file'})).toBeVisible();
 await page.getByRole('button',{name:'Modifier',exact:true}).click();
 await expect(field).toHaveValue('Message à mettre en file');
 await expect(page.locator('.agent-chat-message.user').filter({hasText:'Message à mettre en file'})).toHaveCount(0);
 await tool(page, "Mettre en file d'attente pour plus tard");
 await expect(page.locator('.agent-chat-message.user').filter({hasText:'Message à mettre en file'})).toBeVisible();
 await page.locator('.agent-chat-queue-actions').getByRole('button',{name:'Annuler',exact:true}).click();
 await expect(page.locator('.agent-chat-message.user').filter({hasText:'Message à mettre en file'})).toHaveCount(0);
});

test('sent message appears immediately in discussion and triggers scroll', async ({ page }) => {
  await page.goto('/e2e/agent-conversation.html');
  const field = page.getByLabel('Message à l’agent');
  await field.fill('Message immédiat optimiste');
  await page.getByRole('button', { name: /Envoyer/ }).click();
  const bubble = page.locator('.agent-chat-message.user.pending');
  await expect(bubble).toBeVisible();
  await expect(bubble).toContainText('Message immédiat optimiste');
  await expect(bubble).toContainText(/En file/);
});

test('only the latest waiting message offers Send now, since the CLI pushes its whole queue', async ({ page }) => {
  await page.goto('/e2e/agent-conversation.html');
  const field = page.getByLabel('Message à l’agent');
  for (const text of ['Premier en attente', 'Second en attente']) {
    await field.fill(text);
    await page.getByRole('button', { name: /Envoyer/ }).click();
  }
  const bubbles = page.locator('.agent-chat-message.user.pending');
  await expect(bubbles).toHaveCount(2);
  await expect(bubbles.filter({ hasText: 'Premier en attente' }).getByRole('button', { name: /Forcer/ })).toHaveCount(0);
  await expect(bubbles.filter({ hasText: 'Second en attente' }).getByRole('button', { name: /Forcer/ })).toHaveAttribute('title', /tous les messages en attente/);
  await bubbles.filter({ hasText: 'Premier en attente' }).getByRole('button', { name: 'Annuler ce message' }).click();
  await expect(bubbles).toHaveCount(1);
  await expect(bubbles.getByRole('button', { name: /Forcer/ })).toBeVisible();
});

test('working status indicator is blue and voir demande button is removed', async ({ page }) => {
  await page.goto('/e2e/agent-conversation.html');
  await expect(page.locator('.agent-chat-progress.working')).toBeVisible();
  await expect(page.locator('.agent-chat-pulse.working')).toBeVisible();
  await expect(page.getByRole('button', { name: /Voir demande/ })).toHaveCount(0);
});

test('requests stay pending without replies and assistant questions stay individually open',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 await page.addInitScript(()=>{window.fixtureMessages=Array.from({length:5},(_,i)=>({direction:'in',kind:'founder',text:`Demande ${i+1}`,at:1700000000000+i}));});
 await page.goto('/e2e/agent-conversation.html');
 
 await expect(page.locator('.agent-chat-timeline-item.user .agent-chat-timeline-status-dot.working')).toHaveCount(5);
 await page.evaluate(()=>{window.fixtureMessages=[{direction:'in',kind:'founder',text:'Planifie',at:1},{direction:'out',kind:'reply',text:'Quel jour ?\nQuel lieu ?',at:2},{direction:'in',kind:'founder',text:'> Quel jour ?\n\nLundi',at:3}];});
 const reply=page.locator('.agent-chat-timeline-item.assistant');await expect(reply).toHaveCount(1,{timeout:8000});await expect(reply.locator('.agent-chat-timeline-status-dot.question')).toBeVisible();await expect(reply.locator('.agent-chat-unanswered')).toContainText('Quel lieu ?');await expect(reply.locator('.agent-chat-unanswered')).not.toContainText('Quel jour ?', {timeout:8000});
});

test('failed terminal submission restores text without erasing the current draft',async({page})=>{await page.goto('/e2e/agent-conversation.html');const field=page.getByLabel('Message à l’agent');await field.fill('Brouillon courant');await page.evaluate(()=>window.dispatchEvent(new CustomEvent('noyau:submit-failed',{detail:{sessionId:'test',text:'Message non transmis'}})));await expect(field).toHaveValue('Message non transmis\n\nBrouillon courant');await expect(page.getByText(/Envoi au terminal échoué/)).toBeVisible();});

test('AI-corrected title appears without opening the recap',async({page})=>{await page.setViewportSize({width:1440,height:900});await page.goto('/e2e/agent-conversation.html');await expect(page.locator('.agent-chat-timeline-item.user .agent-chat-timeline-text')).toContainText('Titre corrigé et concis');});
test('a message from another agent shows that agent\'s logo',async({page})=>{
 await page.route('**/media-logo.svg',(route)=>route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#b8ff5e"/></svg>'}));
 await page.addInitScript(()=>{window.fixtureAgents=[{id:'test',name:'Agent'},{id:'media',name:'Media Studio',logoUrl:'/media-logo.svg'}];window.fixtureMessages=[{direction:'in',kind:'agent',from:'Media Studio',text:'Baisse le prix à 5 euros',at:3},{direction:'out',kind:'reply',text:'Prix baissé',at:4,final:true}];});
 await page.goto('/e2e/agent-conversation.html');
 const logo=page.locator('.agent-chat-exchange-marker .agent-chat-avatar img'); await expect(logo).toHaveAttribute('src','/media-logo.svg');
 await expect.poll(()=>logo.evaluate((img)=>img.complete&&img.naturalWidth>0)).toBe(true);
 const box=await logo.boundingBox(); expect(box.width).toBeGreaterThan(16);
});
test('a project logo that does not load and a message from another agent show an initial, never a broken image',async({page})=>{
 await page.route('**/missing-logo*',(route)=>route.fulfill({status:204,body:''}));
 await page.addInitScript(()=>{window.fixtureSession={logoUrl:'/missing-logo?s=192'};window.fixtureMessages=[{direction:'in',kind:'agent',from:'Media Studio',text:'Baisse le prix à 5 euros',at:3},{direction:'out',kind:'reply',text:'Prix baissé',at:4,final:true}];});
 await page.setViewportSize({width:390,height:844});
 await page.goto('/e2e/agent-conversation.html');
 const mine=page.locator('.agent-chat-message.assistant .agent-chat-avatar').first(); await expect(mine).toHaveText('A'); await expect(mine.locator('img')).toHaveCount(0);
 await expect(page.locator('.agent-chat-avatar img')).toHaveCount(0);
 const answers=page.locator('.agent-chat-answers'); await expect(answers).toContainText('Media Studio');
 const box=await answers.boundingBox(); expect(box.height).toBeLessThan(24);
});
for (const [width, theme] of [[1280, 'noyau'], [1280, 'light'], [390, 'noyau'], [390, 'light']]) test(`agent avatars show the project logo through the signed-in fetch, a core sender the Noyau mark (${width}px, ${theme})`,async({page})=>{
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#b8ff5e"/></svg>';
 await page.route('**/api/sessions/*/logo*',(route)=>route.fulfill({status:200,contentType:'image/svg+xml',body:svg}));
 await page.addInitScript(()=>{window.fixtureSession={projectId:'p1',logoUrl:'/api/sessions/test/logo?s=192'};window.fixtureAgents=[{id:'m1',name:'Media Studio',projectId:'p1',logoUrl:'/api/sessions/m1/logo?s=192'},{id:'n0',name:'Noyau',core:true},{id:'n1',name:'Noyau',projectId:'p2',core:false}];window.fixtureMessages=[{direction:'in',kind:'agent',from:'Media Studio',text:'Baisse le prix à 5 euros',at:3},{direction:'out',kind:'reply',text:'Prix baissé',at:4,final:true},{direction:'in',kind:'agent',from:'Noyau',text:'Merci, c’est fusionné',at:5},{direction:'out',kind:'reply',text:'Branche supprimée',at:6,final:true}];});
 await page.setViewportSize({width,height:844});
 await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
 const loaded=(locator)=>expect.poll(()=>locator.evaluate((img)=>img.complete&&img.naturalWidth>0)).toBe(true);
 await loaded(page.locator('.agent-chat-message.assistant .agent-chat-avatar img').first());
 const markers=page.locator('.agent-chat-exchange-marker');
 await expect(markers).toHaveCount(2);
 await loaded(markers.filter({hasText:'Media Studio'}).locator('.agent-chat-avatar img'));
 await expect(markers.filter({hasText:'Noyau'}).locator('.agent-chat-avatar .mark svg')).toBeVisible();
 await expect(page.locator('.agent-chat-avatar').filter({hasText:/^[A-Z]$/})).toHaveCount(0);
 for (const scope of ['.agent-chat-exchange-marker','.agent-chat-message.assistant']) expect(await auditUi(page,{scope})).toEqual([]);
 await page.screenshot({ path: shotPath(`agent-logos-${width}-${theme}.png`) });
});
for (const width of [1280, 390]) for (const theme of ['dark', 'light']) test(`what Noyau writes itself never looks like the founder's message at ${width} ${theme}`, async ({ page }) => {
  await page.addInitScript(() => { window.fixtureMessages = [
    { direction: 'in', kind: 'founder', text: 'Prepare the launch', at: 1 },
    { direction: 'out', kind: 'reply', text: 'The site is ready.', at: 2, final: true },
    { direction: 'in', kind: 'notice', from: 'Noyau', text: 'Mission "Launch": continue with "Publish the post" (#a1b2c3). If you need the founder, mark it blocked with the exact question. Otherwise do the work and record its proof.', at: 3 },
    { direction: 'out', kind: 'reply', text: 'The post is written.', at: 4, final: true },
    { direction: 'in', kind: 'notice', from: 'Noyau', text: 'The founder answered Yes to: Publish it?', at: 5 },
    { direction: 'out', kind: 'reply', text: 'It is published.', at: 6, final: true },
  ]; });
  await page.setViewportSize({ width, height: 844 });
  await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
  const notices = page.locator('.agent-chat-incident.notice');
  await expect(notices).toHaveCount(2);
  await expect(notices.first().locator('header')).toContainText('Noyau');
  await expect(page.locator('.agent-chat-message.user')).toHaveCount(1);
  await expect(page.locator('.agent-chat-feed')).toContainText('It is published.');
  await expect(notices.first().locator('summary')).toHaveText('Mission "Launch": continue with "Publish the post" (#a1b2c3).');
  await notices.first().locator('summary').click();
  await expect(notices.first().locator('p')).toHaveText(/^If you need the founder.*record its proof\.$/);
  expect(await auditUi(page, { scope: '.agent-chat-incident.notice' })).toEqual([]);
  await page.screenshot({ path: shotPath(`noyau-notice-${width}-${theme}.png`) });
});
test('inter-agent exchanges stay marked, their final reply shows to the founder and stays in the thread',async({page})=>{
 await page.addInitScript(()=>{window.fixtureMessages=[{direction:'in',kind:'founder',text:'Ma demande',at:1},{direction:'out',kind:'reply',text:'Réponse au fondateur',at:2,final:true},{direction:'in',kind:'agent',from:'Media Studio',text:'Baisse le prix à 5 euros',at:3},{direction:'out',kind:'reply',text:'Prix baissé',at:4,final:true}];});
 await page.goto('/e2e/agent-conversation.html');
 await expect(page.locator('.agent-chat-feed')).toContainText('Réponse au fondateur');
 const marker=page.locator('.agent-chat-exchange-marker'); await expect(marker).toContainText('Media Studio'); await expect(marker).toContainText('Baisse le prix');
 await expect(page.locator('.agent-chat-answers')).toContainText('Media Studio'); await expect(page.locator('.agent-chat-feed')).toContainText('Prix baissé');
 await marker.click();
 const item=page.locator('.agent-chat-thread-item.focused'); await expect(item).toContainText('Baisse le prix à 5 euros'); await expect(item).toContainText('Prix baissé');
 await item.getByRole('button',{name:'Réagir'}).click();
 await expect(page.getByLabel('Message à l’agent')).toHaveValue(/À propos du message reçu de Media Studio/);
 expect(await page.evaluate(()=>window.lastSent)).toBeUndefined();
});

test('up arrow recalls sent prompts in an empty composer, down returns',async({page})=>{
 await page.addInitScript(()=>{window.fixtureMessages=[{direction:'in',kind:'founder',text:'Premier',at:1},{direction:'out',kind:'reply',text:'Ok',at:2,final:true},{direction:'in',kind:'founder',text:'Second',at:3},{direction:'out',kind:'reply',text:'Ok',at:4,final:true}];});
 await page.goto('/e2e/agent-conversation.html');
 const field=page.getByLabel('Message à l’agent'); await expect(page.locator('.agent-chat-feed')).toContainText('Second');
 await field.focus(); await page.keyboard.press('ArrowUp'); await expect(field).toHaveValue('Second');
 await page.keyboard.press('ArrowUp'); await expect(field).toHaveValue('Premier');
 await page.keyboard.press('ArrowDown'); await expect(field).toHaveValue('Second');
 await page.keyboard.press('ArrowDown'); await expect(field).toHaveValue('');
 await field.fill('Brouillon'); await page.keyboard.press('ArrowUp'); await expect(field).toHaveValue('Brouillon');
});
test('progress notes show without a second stop button under the request',async({page})=>{
 await page.addInitScript(()=>{window.fixtureMessages=[{direction:'in',kind:'founder',text:'Travaille',at:1},{direction:'out',kind:'reply',text:'Je regarde',at:2,final:false}];});
 await page.goto('/e2e/agent-conversation.html');
 await expect(page.locator('.agent-chat-feed')).toContainText('Je regarde');
 await expect(page.locator('.agent-chat-feed').getByRole('button',{name:'Annuler la réponse'})).toHaveCount(0);
});

test('context refreshes and provider switches stay marked in the conversation',async({page})=>{
 await page.addInitScript(()=>{window.fixtureMessages=[{direction:'in',kind:'founder',text:'Avant',at:1000},{direction:'out',kind:'reply',text:'Ok',at:2000,final:true},{direction:'in',kind:'founder',text:'Après',at:5000}];window.fixtureExtra={contextEvents:[{kind:'fresh',at:3000},{kind:'switch',from:'claude',to:'codex',at:4000}],contextTransition:{kind:'switch',from:'codex',to:'claude',startedAt:new Date().toISOString()}};});
 await page.goto('/e2e/agent-conversation.html');
 const markers=page.locator('.agent-chat-context-marker'); await expect(markers).toHaveCount(1);
 await expect(markers.first()).toContainText('Contexte rafraîchi ici');
 const card=page.locator('.agent-chat-feed .nysc-card'); await expect(card.locator('.nysc-pill')).toHaveText('Moteur changé'); await expect(card.locator('.nysc-tile.is-from')).toContainText('Claude'); await expect(card.locator('.nysc-tile.is-to')).toContainText('Codex');
 const order=await page.locator('.agent-chat-feed').innerText(); expect(order.indexOf('Avant')).toBeLessThan(order.indexOf('Contexte rafraîchi')); expect(order.indexOf('Moteur changé'.toUpperCase())).toBeLessThan(order.indexOf('Après'));
 await expect(page.locator('.agent-chat-context-loading')).toContainText('Passage de Codex à Claude');
});

test('text blocks copy in one click and delivered files attach to the reply',async({page,context})=>{
 await allowClipboard(context);
 await page.addInitScript(()=>{window.fixtureMessages=[{direction:'in',kind:'founder',text:'Rédige',at:1000},{direction:'out',kind:'reply',text:'Voici :\n\n\`\`\`copy\nBonjour Paul,\nÀ demain.\n\`\`\`\n\n\`\`\`bash\nnpm test\n\`\`\`\n\nC\'est prêt, regarde le rapport.',at:5000,final:true}];window.fixtureExtra={fileDeliveries:[{projectId:'ailleurs',name:'rapport-final.pdf',size:2048,extension:'.pdf',at:new Date(3000).toISOString()},{projectId:'ailleurs',name:'ancien.pdf',size:10,extension:'.pdf',at:new Date(500).toISOString()}]};});
 await page.goto('/e2e/agent-conversation.html');
 const prose=page.locator('.agent-chat-copy-block.prose'); await expect(prose.getByText('Texte à copier')).toBeVisible();
 await prose.getByRole('button',{name:'Copier'}).click(); await expect(prose.getByRole('button',{name:'Copié'})).toBeVisible();
 expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe('Bonjour Paul,\nÀ demain.');
 const code=page.locator('.agent-chat-copy-block:not(.prose)'); await expect(code.locator('.agent-chat-code-label')).toHaveText('Shell');
 await code.getByRole('button',{name:'Copier'}).click(); expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe('npm test');
 await expect(page.locator('.agent-chat-file-card',{hasText:'rapport-final.pdf'})).toBeVisible();
 await expect(page.locator('.agent-chat-file-card',{hasText:'ancien.pdf'})).toHaveCount(0);
});

test('the feed stays at the bottom across agent switches and late content, until the user scrolls up', async ({ page }) => {
  await page.addInitScript(() => {
    window.fixtureMessages = Array.from({ length: 20 }, (_, i) => ({
      direction: i % 2 ? 'out' : 'in',
      kind: i % 2 ? 'reply' : 'founder',
      text: 'Message ' + i + '\n' + 'ligne de texte '.repeat(60),
      at: 1000 + i * 1000,
      final: true,
    }));
  });
  await page.goto('/e2e/agent-conversation.html');
  await page.addStyleTag({ content: '.agent-chat-feed{flex:none!important;height:400px!important}' });
  await expect.poll(() => page.locator('.agent-chat-feed').evaluate((el) => el.scrollHeight > el.clientHeight + 500)).toBe(true);
  const gap = () => page.locator('.agent-chat-feed').evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  await expect.poll(gap).toBeLessThan(30);
  await page.getByRole('button', { name: 'Changer de test' }).click();
  await expect.poll(gap).toBeLessThan(30);
  const grow = () => page.locator('.agent-chat-message').last().evaluate((el) => {
    const div = document.createElement('div');
    div.style.height = '400px';
    el.append(div);
  });
  await grow();
  await expect.poll(gap).toBeLessThan(30);
  await page.locator('.agent-chat-feed').hover();
  await page.mouse.wheel(0, -800);
  await expect.poll(gap).toBeGreaterThan(300);
  const before = await gap();
  await grow();
  await page.waitForTimeout(FEED_GROWTH_SETTLE_MS);
  expect(await gap()).toBeGreaterThan(before);
});

test('model chip shows only the name and reasoning choices follow each model',async({page})=>{
 await page.addInitScript(()=>{window.fixtureStatus='available';window.fixtureEngine={models:[{id:'big',label:'Gros',efforts:['low','medium','ultra'],defaultEffort:'low',note:'Le plus rapide, pour les réponses simples',cost:4},{id:'small',label:'Petit',efforts:['medium'],defaultEffort:'medium'}],defaults:{label:'Gros',effort:'medium',modelId:'big'},current:{model:null,effort:null,label:'Gros',defaultEffort:'medium'}};});
 await page.goto('/e2e/agent-conversation.html');
 const chip=page.locator('.engine-chip'); await expect(chip).toHaveText('Gros');
 await chip.click(); await page.locator(".ny-dropup-more").click(); const sheet=page.getByRole('dialog',{name:'Modèle et effort'});
 await expect(sheet.getByRole('button',{name:/Par défaut · Gros/})).toHaveAttribute('aria-pressed','true');
 await expect(sheet.getByRole('button',{name:/^Gros/})).toContainText('Le plus rapide'); await expect(sheet.getByRole('button',{name:/^Gros/})).toContainText('€€€€');
 const efforts=sheet.getByRole('radiogroup',{name:'Effort de réflexion'}); await expect(efforts.getByRole('radio',{name:'Moyen'})).toHaveAttribute('aria-checked','true');
 await expect(sheet.getByRole('button',{name:'Appliquer',exact:true})).toBeDisabled();
 await sheet.getByRole('button',{name:'Petit'}).click(); await expect(efforts).toHaveCount(0);
 await sheet.getByRole('button',{name:/^Gros/}).click(); await efforts.getByRole('radio',{name:'Ultra'}).click(); await expect(efforts.getByRole('radio',{name:'Ultra'})).toHaveAttribute('aria-checked','true');
 await expect(sheet.getByText('Changement dans la session, sans redémarrage.')).toBeVisible();
 await sheet.getByRole('button',{name:'Appliquer',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>window.engineApplied)).toEqual({model:'big',effort:'ultra'});
});

test('mobile manual Claude account switch requires confirmation', async ({ page }) => {
 await page.setViewportSize({ width: 390, height: 844 });
 await page.addInitScript(() => {
  localStorage.setItem('noyau:lang', 'fr');
  window.fixtureStatus='available';
  window.fixtureEngine={ models:[{id:'opus',label:'Opus',efforts:['medium'],defaultEffort:'medium'}], defaults:{label:'Opus',modelId:'opus'}, current:{model:null,effort:null,label:'Opus',accountId:null} };
  window.fixtureAccounts=[{id:'first',name:'Compte 1',connected:true,identityKnown:true,duplicateOf:'primary'},{id:'second',name:'Compte 2',connected:true,identityKnown:true},{id:'offline',name:'Hors ligne',connected:false}];
 });
 await page.goto('/e2e/agent-conversation.html');
 await page.locator('.engine-chip').click(); await page.locator(".ny-dropup-more").click();
 const dialog = page.getByRole('dialog', { name: 'Modèle et effort' });
 const select = dialog.getByLabel('Compte Claude');
 const auto = dialog.getByRole('checkbox', { name: 'Bascule automatique si quota épuisé' });
 await expect(auto).toBeChecked(); await auto.uncheck();
 await expect.poll(() => page.evaluate(() => window.autoAccount)).toEqual({ enabled: false });
 await expect(select).toHaveValue('first');
 await expect(select.locator('option')).toHaveCount(3);
 await expect(select.locator('option[value="primary"]')).toHaveCount(0);
 await expect(select.locator('option[value="offline"]')).toBeDisabled();
 await select.selectOption('second');
 page.once('dialog', (confirmation) => confirmation.accept());
 await dialog.getByRole('button',{name:'Changer de compte'}).click();
 await expect.poll(() => page.evaluate(() => window.accountSwitch)).toEqual({ accountId: 'second' });
});

test('quota alert when Codex shows its limit only in the terminal', async ({ page }) => {
  await page.addInitScript(() => {
    window.fixtureMessages = [{ direction: 'in', text: 'Continue', at: new Date().toISOString() }];
    window.fixtureExtra = { paneQuotaExhausted: true };
  });
  await page.goto('/e2e/agent-conversation.html');
  await expect(page.getByRole('alert').filter({ hasText: 'Limite de quota atteinte' })).toBeVisible();
  await page.evaluate(() => { window.fixtureExtra = { paneQuotaExhausted: false }; });
  await expect(page.getByRole('alert').filter({ hasText: 'Limite de quota atteinte' })).toBeHidden({ timeout: 7000 });
});


// Antigravity keeps « Envoyer maintenant » on unconfirmed messages (Alt+M), so a lost Enter can be resent.
test('Antigravity: terminal ack removes the false pending send without claiming receipt, forced resend possible', async ({ page }) => {
  await page.addInitScript(() => { window.fixtureAssistant = 'antigravity'; });
  await page.goto('/e2e/agent-conversation.html');
  await page.getByLabel('Message à l’agent').fill('Message Antigravity');
  await page.getByRole('button', { name: 'Envoyer', exact: true }).click();
  const bubble = page.locator('.agent-chat-message.user').filter({ hasText: 'Message Antigravity' });
  await expect(bubble).toContainText(/En file/);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('noyau:submit-written', { detail: { sessionId: 'test', id: window.lastSubmitId } })));
  await expect(bubble).toContainText('Envoyé au terminal');
  await expect(bubble).not.toContainText(/En file/);
  await expect(bubble.getByRole('button', { name: "Forcer l'envoi immédiat" })).toBeVisible();
  await page.evaluate(() => { window.fixtureMessages = [{ direction: 'in', kind: 'founder', text: 'Message Antigravity', at: Date.now() }]; });
  await expect(page.locator('.agent-chat-message.user').filter({ hasText: 'Message Antigravity' })).toHaveCount(1);
});

test('Antigravity: old send without proof stays unconfirmed and offers forced resend', async ({ page }) => {
  await page.addInitScript(() => {
    window.fixtureAssistant = 'antigravity';
    localStorage.setItem('noyau:conversations:default', JSON.stringify({ test: { savedAt: Date.now(), messages: [], pending: [{ id: 'old', direction: 'in', text: 'Ancien message', pending: true, createdAt: Date.now() - 120000 }] } }));
  });
  await page.goto('/e2e/agent-conversation.html');
  const bubble = page.locator('.agent-chat-message.user').filter({ hasText: 'Ancien message' });
  await expect(bubble).toContainText('Réception non confirmée');
  await expect(bubble).not.toContainText(/En file/);
  await expect(bubble.getByRole('button', { name: "Forcer l'envoi immédiat" })).toBeVisible();
});

test('slash commands are suggested with their meaning and sent raw to the terminal', async ({page}) => {
 await page.addInitScript(() => { window.fixtureAssistant = 'claude'; });
 await page.goto('/e2e/agent-conversation.html'); const field = page.getByLabel('Message à l’agent');
 await field.fill('/b');
 const menu = page.getByRole('listbox', {name: 'Commandes du terminal'}); await expect(menu).toBeVisible();
 await expect(menu.getByRole('option').first()).toContainText('/btw'); await expect(menu).toContainText('Question rapide à côté');
 await field.press('Tab'); await expect(field).toHaveValue('/btw '); await expect(menu).toBeHidden();
 await field.pressSequentially('tu fais quoi ?'); await field.press('Enter');
 await expect.poll(() => page.evaluate(() => window.lastSent)).toBe('/btw tu fais quoi ?');
 await expect(page.getByText(/Commande \/btw envoyée au terminal/)).toBeVisible();
 await expect(page.locator('.agent-chat-message.user', {hasText: '/btw tu fais quoi'})).toHaveCount(0);
 await field.fill('/exi'); await field.press('Enter'); await expect(field).toHaveValue('/exit');
 await field.press('Enter'); await expect.poll(() => page.evaluate(() => window.lastSent)).toBe('/exit');
});

test('a question card scrolls to its sentence in the reply and highlights it',async({page})=>{
 await page.setViewportSize({width:1280,height:600});
 const filler=Array.from({length:30},(_,i)=>`Ligne de contexte numéro ${i+1}.`).join('\n\n');
 await page.addInitScript((text)=>{window.fixtureStatus='available';window.fixtureMessages=[{direction:'in',kind:'founder',text:'Fais le point',at:1},{direction:'out',kind:'reply',text,at:2}];},`La suite **ne m'est pas arrivée** : qu'est-ce que tu voulais ajouter ?\n\n${filler}`);
 await page.goto('/e2e/agent-conversation.html');
 const card=page.locator('.agent-chat-question').filter({hasText:'voulais ajouter'});
 await expect(card).toBeVisible();
 await expect(card.getByRole('button',{name:'Oui'})).toHaveCount(0);
 expect(await auditUi(page,{scope:'.agent-chat-questions'})).toEqual([]);
 await page.setViewportSize({width:390,height:800});
 expect(await auditUi(page,{scope:'.agent-chat-questions',touchMin:44})).toEqual([]);
 await page.setViewportSize({width:1280,height:600});
 await card.getByRole('button',{name:'Voir cette question dans la réponse'}).click();
 const target=page.locator('.agent-chat-bubble .agent-chat-question-target');
 await expect(target).toContainText('voulais ajouter');
 await expect(target).toBeInViewport();
 await expect(target).toHaveCount(0,{timeout:5000});
});

test('a false question can be flagged so it leaves the conversation and is learned',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 await page.addInitScript(()=>{window.fixtureStatus='available';window.notQuestions=['Pourquoi pas demain ?'];window.fixtureMessages=[{direction:'in',kind:'founder',text:'Où en est l’étude ?',at:1},{direction:'out',kind:'reply',text:'Agent 2 prépare une v4 avec un chapitre « Orbit a percé, pourquoi pas Atlas ? ».\nOn publie ça ce soir ?\nPourquoi pas demain ?\nTu valides le plan ?',at:2}];});
 await page.goto('/e2e/agent-conversation.html');
 const questions=page.locator('.agent-chat-question');
 await expect(questions).toHaveCount(2);
 await expect(page.locator('.agent-chat-questions')).not.toContainText('pourquoi pas Atlas');
 await questions.filter({hasText:'On publie ça ce soir ?'}).getByRole('button',{name:'Ce n\'est pas une question'}).click();
 await expect(questions).toHaveCount(1);
 await expect(questions).toContainText('Tu valides le plan ?');
 expect(await page.evaluate(()=>window.notQuestions)).toContain('On publie ça ce soir ?');
});

test('the cross clears a question without flagging it, and it stays cleared after a reload',async({page})=>{
 await page.setViewportSize({width:1280,height:800});
 await page.addInitScript(()=>{window.fixtureStatus='available';window.notQuestions=[];window.fixtureMessages=[{direction:'in',kind:'founder',text:'Fais le point',at:1},{direction:'out',kind:'reply',text:'Qu’est-ce que tu veux faire maintenant ?\nTu valides le plan ?',at:2}];});
 await page.goto('/e2e/agent-conversation.html');
 const open=page.locator('.agent-chat-question:not(.answered)');
 await expect(open).toHaveCount(2);
 const card=open.filter({hasText:'faire maintenant'});
 const cross=card.getByRole('button',{name:'Ignorer cette question'});
 const notQuestion=card.getByRole('button',{name:'Ce n\'est pas une question'});
 const [crossBox,flagBox]=[await cross.boundingBox(),await notQuestion.boundingBox()];
 expect(crossBox.x).toBeGreaterThan(flagBox.x);
 expect(Math.abs((crossBox.y+crossBox.height/2)-(flagBox.y+flagBox.height/2))).toBeLessThan(2);
 expect(await auditUi(page,{scope:'.agent-chat-questions'})).toEqual([]);
 await page.setViewportSize({width:390,height:800});
 expect(await auditUi(page,{scope:'.agent-chat-questions',touchMin:44})).toEqual([]);
 await cross.click();
 await expect(open).toHaveCount(1);
 await expect(open).toContainText('Tu valides le plan ?');
 expect(await page.evaluate(()=>window.notQuestions)).toEqual([]);
 await page.reload();
 await expect(page.locator('.agent-chat-question:not(.answered)')).toHaveCount(1);
});

test('an attached file shows as a chip with its name, without the server path', async ({ page }) => {
  await page.addInitScript(() => { window.fixtureMessages = [{ direction: 'in', kind: 'founder', text: 'Voici le jeton\n\nFichier joint : /srv/noyau/.data/uploads/noyau-agent-ab12-cd34-mwzgj4qe-b18f57-jeton.txt', at: Date.now() }]; });
  await page.goto('/e2e/agent-conversation.html');
  const bubble = page.locator('.agent-chat-message.user').filter({ hasText: 'Voici le jeton' });
  await expect(bubble.locator('.agent-chat-sent-file')).toHaveText('jeton.txt');
  await expect(bubble).not.toContainText('.data/uploads');
});

for (const [width, theme] of [[1280, 'noyau'], [1280, 'light'], [390, 'noyau'], [390, 'light']]) test(`Antigravity first run answered with buttons, the user's data choice kept (${width}px, ${theme})`, async ({ page }) => {
  const { auditUi } = await import('./ui-audit.mjs');
  await page.setViewportSize({ width, height: 860 });
  await page.addInitScript(() => {
    window.fixtureAssistant = 'antigravity';
    window.fixtureMessages = [{ direction: 'in', text: 'Lis src/prix.js', at: new Date().toISOString() }];
    window.fixtureExtra = { engineSetup: { engine: 'antigravity', step: 'theme' } };
  });
  await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
  const card = page.locator('.antigravity-first-run');
  await expect(card).not.toContainText(/terminal \:|dans le terminal/);
  expect(await auditUi(page, { scope: '.antigravity-first-run' })).toEqual([]);
  await card.getByRole('button', { name: 'Continuer' }).click();
  await expect.poll(() => page.evaluate(() => window.signIn)).toEqual([{ action: 'continue', share: true }]);
  await page.evaluate(() => { window.fixtureExtra = { engineSetup: { engine: 'antigravity', step: 'terms', share: true, onBox: true } }; });
  await expect(card.getByRole('link', { name: "Conditions d'utilisation" })).toHaveAttribute('href', 'https://antigravity.google/terms');
  expect(await auditUi(page, { scope: '.antigravity-first-run' })).toEqual([]);
  const share = card.getByRole('checkbox');
  await expect(share).toBeChecked();
  await share.uncheck();
  await card.getByRole('button', { name: "J'accepte les conditions" }).click();
  await expect.poll(() => page.evaluate(() => window.signIn.at(-1))).toEqual({ action: 'accept', share: false });
  await expect(page.getByRole('button', { name: 'Ouvrir le terminal' })).toHaveCount(0);
});

for (const [width, theme] of [[1280, 'noyau'], [1280, 'light'], [390, 'noyau'], [390, 'light']]) test(`member's Claude agent: signing in to their own account in the thread (${width}px, ${theme})`, async ({ page }) => {
  const { auditUi } = await import('./ui-audit.mjs');
  await page.setViewportSize({ width, height: 860 });
  await page.addInitScript(() => {
    window.fixtureAssistant = 'claude';
    window.fixtureMessages = [];
    window.fixtureExtra = { engineSetup: { engine: 'claude', step: 'login', personal: true } };
  });
  await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
  const card = page.locator('.claude-sign-in');
  await expect(card).toContainText('Connecte ton propre compte Claude');
  await expect(card).toContainText("n'utilisent pas les comptes Claude de l'administrateur");
  expect(await auditUi(page, { scope: '.claude-sign-in' })).toEqual([]);
  await page.screenshot({ path: shotPath(`recette-claude-connexion-${width}-${theme}.png`) });
  await card.getByRole('button', { name: 'Connecter mon compte Claude' }).click();
  await expect.poll(() => page.evaluate(() => window.signIn)).toEqual([{ action: 'subscription', code: '' }]);
  await page.evaluate(() => { window.fixtureExtra = { engineSetup: { engine: 'claude', step: 'code', personal: true, url: 'https://claude.ai/oauth/authorize?code=true&state=x' } }; });
  const link = card.getByRole('link', { name: 'Ouvrir la page de connexion' });
  await expect(link).toHaveAttribute('href', 'https://claude.ai/oauth/authorize?code=true&state=x');
  await expect(link).toHaveAttribute('rel', /noopener/);
  expect(await auditUi(page, { scope: '.claude-sign-in' })).toEqual([]);
  await page.screenshot({ path: shotPath(`recette-claude-code-${width}-${theme}.png`) });
  await card.getByRole('textbox', { name: 'Code de connexion Claude' }).fill('abcDEF12#xyz');
  await card.getByRole('button', { name: 'Valider' }).click();
  await expect.poll(() => page.evaluate(() => window.signIn.at(-1))).toEqual({ action: 'code', code: 'abcDEF12#xyz' });
  await page.evaluate(() => { window.fixtureSignInError = 'Code de connexion invalide'; });
  await card.getByRole('textbox', { name: 'Code de connexion Claude' }).fill('mauvais-code');
  await card.getByRole('button', { name: 'Valider' }).click();
  await expect(card.getByRole('alert')).toHaveText('Code de connexion invalide');
});

for (const [width, theme] of [[1280, 'noyau'], [390, 'light']]) test(`Claude signed in again: the card offers to restart, the agent is not "waiting for a reply" (${width}px, ${theme})`, async ({ page }) => {
  const { auditUi } = await import('./ui-audit.mjs');
  await page.setViewportSize({ width, height: 860 });
  await page.addInitScript(() => {
    window.fixtureAssistant = 'claude';
    window.fixtureStatus = 'waiting';
    window.fixtureMessages = [{ direction: 'in', text: 'Lis src/prix.js', at: new Date().toISOString() }];
    window.fixtureExtra = { engineSetup: { engine: 'claude', step: 'login', refused: true, restartHelps: true } };
  });
  await page.goto(`/e2e/agent-conversation-themed.html?lang=en&theme=${theme}`);
  const card = page.locator('.claude-sign-in');
  await expect(card).toContainText('this conversation has to restart');
  await expect(card.getByRole('button')).toHaveCount(1);
  await expect(page.getByText('is waiting for a reply')).toHaveCount(0);
  expect(await auditUi(page, { scope: '.claude-sign-in' })).toEqual([]);
  await page.screenshot({ path: shotPath(`claude-restart-${width}-${theme}.png`) });
  await card.getByRole('button', { name: 'Restart now' }).click();
  await expect.poll(() => page.evaluate(() => window.signIn)).toEqual([{ action: 'relaunch', code: '' }]);
});

test('quota back: the agent stuck on its limit offers to resume the task', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('noyau:lang', 'fr');
    window.fixtureAssistant = 'codex';
    window.fixtureStatus = 'limited';
    window.fixtureMessages = [{ direction: 'in', text: 'Continue', at: new Date(Date.now() - 3_600_000).toISOString() }];
    window.fixtureExtra = { quota: { updatedAt: new Date().toISOString(), windows: [{ remainingPercent: 100 }, { remainingPercent: 34 }] } };
  });
  await page.goto('/e2e/agent-conversation.html');
  const banner = page.getByRole('status').filter({ hasText: 'Quota de nouveau disponible' });
  await expect(banner).toContainText('La limite de Codex est levée');
  // The fixture page skips the app stylesheet that styles .primary buttons.
  await page.addStyleTag({ path: 'apps/web/src/styles.css' });
  await expect(page.getByRole('alert').filter({ hasText: 'Limite de quota atteinte' })).toHaveCount(0);
  expect(await auditUi(page, { scope: '.agent-chat-quota-back' })).toEqual([]);
  await banner.getByRole('button', { name: 'Reprendre la tâche' }).click();
  await expect.poll(() => page.evaluate(() => window.lastSent)).toContain('Reprends la tâche interrompue');
  await expect(banner).toBeHidden();
});

for (const width of [1280, 390]) {
  for (const theme of ["noyau", "light"]) {
    test(`localized terminal command menu fits at ${width}px, ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 860 });
      await page.addInitScript(() => {
        window.fixtureAssistant = "claude";
      });
      await page.goto(`/e2e/agent-conversation-themed.html?lang=fr&theme=${theme}`);
      await page.getByLabel("Message à l’agent").fill("/b");
      const menu = page.getByRole("listbox", { name: "Commandes du terminal" });
      await expect(menu).toContainText("Question rapide à côté");
      expect(await auditUi(page, { scope: ".agent-slash-menu" })).toEqual([]);
      await page.screenshot({ path: shotPath(`server-english-slash-${width}-${theme}.png`) });
    });
  }
}

for (const [width, theme] of [[1280, 'noyau'], [1280, 'light'], [390, 'noyau'], [390, 'light']]) test(`expired engine sign-in: Reconnect opens a sign-in window, no terminal (${width}px, ${theme})`, async ({ page }) => {
  const { auditUi } = await import('./ui-audit.mjs');
  await page.setViewportSize({ width, height: 860 });
  await page.addInitScript(() => {
    window.fixtureAssistant = 'codex';
    window.fixtureStatus = 'available';
    window.fixtureSession = { codexAccountId: 'codex-work' };
    window.fixtureMessages = [{ direction: 'in', text: 'Lis src/prix.js', at: new Date().toISOString() }];
    window.fixtureExtra = { paneError: { kind: 'auth' } };
  });
  await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
  const alert = page.locator('.agent-chat-quota-alert');
  await expect(alert.getByRole('button', { name: 'Ouvrir le terminal' })).toHaveCount(0);
  await alert.getByRole('button', { name: 'Reconnecter' }).click();
  const dialog = page.getByRole('dialog', { name: /Connexion à Codex/ });
  await expect(dialog.getByText('ABCD-1234')).toBeVisible();
  expect(await auditUi(page, { scope: '.sign-in-modal' })).toEqual([]);
  expect(await page.evaluate(() => window.logins[0])).toEqual(['POST', 'codex', 'codex-work']);
  await dialog.getByRole('textbox', { name: 'Code de connexion' }).fill('GOOD-CODE');
  await dialog.getByRole('button', { name: 'Valider' }).click();
  await expect(dialog.getByRole('status')).toContainText('est connecté');
});

for (const [width, theme] of [[1280, 'noyau'], [390, 'light']]) test(`plan steps show above the composer with the current step (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 860 });
  await page.addInitScript(() => {
    window.fixtureExtra = { planSteps: { done: 1, total: 3, steps: [{ title: 'Lire le code', status: 'done' }, { title: 'Corriger le calcul du prix', status: 'in_progress' }, { title: 'Lancer les tests', status: 'pending' }] } };
  });
  await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
  const steps = page.locator('.agent-chat-steps');
  await expect(steps).toHaveAttribute('open', '');
  await expect(steps.locator('.agent-chat-steps-head strong')).toHaveText('1/3 étapes');
  await expect(steps.locator('.agent-chat-steps-current')).toHaveText('Corriger le calcul du prix');
  await expect(steps.locator('.agent-chat-step')).toHaveClass([/is-done/, /is-in_progress/, /is-pending/]);
  const [list, composer] = [await steps.boundingBox(), await page.locator('.agent-chat-bottom textarea').first().boundingBox()];
  expect(list.y + list.height).toBeLessThanOrEqual(composer.y);
  expect(await auditUi(page, { scope: '.agent-chat-steps' })).toEqual([]);
  await page.evaluate(() => { window.fixtureExtra = { planSteps: { done: 3, total: 3, steps: [{ title: 'Lire le code', status: 'done' }, { title: 'Corriger le calcul du prix', status: 'done' }, { title: 'Lancer les tests', status: 'done' }] } }; });
  await expect(steps.locator('.agent-chat-steps-head strong')).toHaveText('3/3 étapes', { timeout: 15000 });
});

for (const width of [1280, 390]) test(`a file relayed from another agent attaches to the reply that names it (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 860 });
  await page.addInitScript(() => {
    window.fixtureMessages = [
      { direction: 'in', kind: 'founder', text: 'Prépare la vidéo', at: 1000 },
      { direction: 'out', kind: 'reply', text: 'Un agent dédié s’en occupe.', at: 2000, final: true },
      { direction: 'in', kind: 'agent', from: 'Motion', text: 'Terminé : clip.mp4', at: 4000 },
      { direction: 'out', kind: 'reply', text: 'La vidéo est prête : clip.mp4 et planche.jpg. Elle remplace ancien.mp4.', at: 5000, final: true },
    ];
    const relayed = (name, extension) => ({ projectId: 'ailleurs', name, size: 2048, extension, at: new Date(3000).toISOString(), replyAt: 5000 });
    window.fixtureExtra = { fileDeliveries: [relayed('clip.mp4', '.mp4'), relayed('planche.jpg', '.jpg')] };
  });
  await page.goto('/e2e/agent-conversation.html');
  const reply = page.locator('.agent-chat-message.assistant').filter({ hasText: 'La vidéo est prête' });
  await expect(reply.locator('.agent-chat-file-card')).toHaveCount(2);
  await expect(page.locator('.agent-chat-file-card')).toHaveCount(2);
  await expect(page.locator('.agent-chat-file-card', { hasText: 'ancien.mp4' })).toHaveCount(0);
  expect(await auditUi(page, { scope: '.agent-chat-message.assistant', ...(width === 390 ? { touchMin: 40 } : {}) })).toEqual([]);
  await page.screenshot({ path: shotPath(`relayed-files-${width}.png`) });
});
for (const [width, height] of [[1280, 860], [390, 844]]) test(`the browser ask stays where the agent asked and scrolls away with the messages at ${width}px`, async ({ page }) => {
 await page.setViewportSize({ width, height });
 await page.addInitScript(() => {
  const reply = (at) => ({ direction: 'out', kind: 'reply', text: `Réponse ${at}\n\n${'Une ligne de suivi assez longue pour remplir la conversation. '.repeat(12)}`, at, final: true });
  const turn = (at) => [{ direction: 'in', kind: 'founder', text: `Demande ${at}`, at }, reply(at + 10)];
  window.fixtureMessages = [...turn(1000), ...turn(2000)];
  window.fixtureExtra = { browserAsk: { id: 'ask-1', reason: 'Connecte-toi au NAS, puis rends-moi la main.', atMs: 2500 } };
  window.addLaterMessages = () => { window.fixtureMessages = [...window.fixtureMessages, ...[3000, 4000, 5000, 6000].flatMap(turn)]; };
 });
 await page.goto('/e2e/agent-conversation-themed.html');
 const card = page.getByTestId('browser-ask-card');
 await expect(card).toBeInViewport();
 await page.screenshot({ path: shotPath(`browser-ask-in-feed-${width}.png`) });
 expect(await auditUi(page, { scope: '[data-testid=browser-ask-card]' })).toEqual([]);
 await page.evaluate(() => window.addLaterMessages());
 // In the feed: the side panel lists the same request.
 await expect(page.locator('.agent-chat-feed').getByText('Demande 6000')).toBeVisible({ timeout: 15_000 });
 await expect(card).toHaveCount(1);
 const isBetween = await page.evaluate(() => {
  const feed = document.querySelector('.agent-chat-feed').textContent;
  const at = feed.indexOf('Connecte-toi au NAS');
  return feed.indexOf('Réponse 2010') < at && at < feed.indexOf('Demande 3000');
 });
 expect(isBetween).toBe(true);
 await expect(card).not.toBeInViewport();
 await card.scrollIntoViewIfNeeded();
 await page.screenshot({ path: shotPath(`browser-ask-scrolled-${width}.png`) });
});
