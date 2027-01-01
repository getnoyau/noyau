// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from '@playwright/test';
import { onPageError } from "./helpers/page-errors.mjs";

// Allow late content growth to settle before measuring the scroll gap.
const FEED_GROWTH_SETTLE_MS = 200;
test.beforeEach(async ({page}) => { await page.addInitScript(() => localStorage.setItem('noyau:lang','fr')); });
test('conversation mounts and remains usable when opening the side panel tools', async ({ page }) => {
 const errors = [];
 onPageError(page, (error) => errors.push(error.message));
 await page.setViewportSize({ width: 1280, height: 860 });
 await page.goto('/e2e/agent-conversation.html');
 await expect(page.getByLabel('Message à l’agent')).toBeVisible();
 const panel = page.locator('.agent-workbench');
 await panel.getByRole('button', { name: 'Historique', exact: true }).click();
 await expect(panel.getByRole('region', { name: 'Historique', exact: true })).toBeVisible();
 await panel.locator('.agent-workbench-head button').first().click();
 await expect(panel.locator('.nyes-tools')).toBeVisible();
 // The terminal opens at once, without a pane in between.
 await panel.getByRole('button', { name: 'Terminal', exact: true }).click();
 await expect.poll(() => page.evaluate(() => window.terminal)).toBe(true);
 expect(errors).toEqual([]);
});

test('the side panel shows nothing of the previous agent after a switch, even when its answer comes late', async ({ page }) => {
 await page.setViewportSize({ width: 1280, height: 860 });
 await page.addInitScript(() => {
  window.fixturePrs = [];
  window.held = {};
  const state = (branch) => ({ repo: true, branch, base: 'main', onBase: true, dirty: false, links: [] });
  window.fixtureApi = (url) => {
   if (url === '/api/system/resources') return Promise.resolve({ cpu: { percent: 20 }, memory: { percent: 30 } });
   if (url === '/api/sessions/test/git/state') return Promise.resolve(state('branch-one'));
   if (url === '/api/sessions/other/git/state') return new Promise((resolve) => { window.held.other = () => resolve(state('branch-two')); });
   return null;
  };
 });
 await page.goto('/e2e/agent-conversation.html');
 const panel = page.locator('.agent-workbench');
 const swap = page.getByRole('button', { name: 'Changer de test' });
 await expect(panel.getByText('branch-one')).toBeVisible();
 await panel.getByRole('button', { name: /^Machine/ }).click();
 await expect(panel.locator('.nyes-detail')).toBeVisible();
 // Read in the page right after the switch: a later look would also pass once the new answer has come.
 const seen = await swap.evaluate(async (button) => {
  button.click();
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const view = document.querySelector('.agent-workbench');
  return { branch: view.textContent.includes('branch-one'), details: view.querySelectorAll('.nyes-detail').length };
 });
 expect(seen).toEqual({ branch: false, details: 0 });
 await expect.poll(() => page.evaluate(() => Boolean(window.held.other))).toBe(true);
 await swap.click();
 await expect(panel.getByText('branch-one')).toBeVisible();
 await page.evaluate(async () => { window.held.other(); await new Promise((done) => setTimeout(done, 200)); });
 await expect(panel.getByText('branch-one')).toBeVisible();
 await expect(panel.getByText('branch-two')).toHaveCount(0);
 // An agent without a repository.
 await page.evaluate(() => { window.fixturePrs = undefined; });
 await swap.click();
 await expect(panel.getByText('branch-one')).toHaveCount(0);
});

test('drafts stay separate when switching between agents', async ({page}) => {
 await page.goto('/e2e/agent-conversation.html'); const field = page.getByLabel('Message à l’agent');
 await field.fill('Brouillon pour premier agent'); await page.getByRole('button',{name:'Changer de test'}).click();
 await expect(field).toHaveValue(''); await field.fill('Brouillon second agent'); await page.getByRole('button',{name:'Changer de test'}).click();
 await expect(field).toHaveValue('Brouillon pour premier agent');
});

// The configurable composer bar keeps these tools in « Plus d’outils » by default.
const tool = async (page, name) => { await page.getByRole('button',{name:'Plus d’outils'}).click(); await page.getByRole('dialog',{name:'Outils du message'}).getByRole('button',{name,exact:true}).click(); };

test('draft and pending attachment survive a reload and clear after sending', async ({page}) => {
 await page.goto('/e2e/agent-conversation.html');
 await page.getByLabel('Message à l’agent').fill('Texte à conserver');
 await page.getByRole('button',{name:'Plus d’outils'}).click();
 await page.getByRole('dialog',{name:'Outils du message'}).locator('input[type=file]').first().setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('png') });
 await expect(page.getByText('photo.png')).toBeVisible(); await page.reload();
 await expect(page.getByLabel('Message à l’agent')).toHaveValue('Texte à conserver'); await expect(page.getByText('photo.png')).toBeVisible();
 await page.getByRole('button',{name:/Envoyer/}).click(); await page.reload();
 await expect(page.getByLabel('Message à l’agent')).toHaveValue(''); await expect(page.getByText('photo.png')).toBeHidden();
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

// Codex has no shortcut to push a message: sending now cuts the turn that runs.
for (const [state, offered] of [['working', 1], ['available', 0]]) {
  test(`Codex ${state}: a message just sent ${offered ? 'can be sent now, ahead of the other turn' : 'is the one it starts on, nothing offers to cut it'}`, async ({ page }) => {
    await page.addInitScript((status) => { window.fixtureAssistant = 'codex'; window.fixtureStatus = status; }, state);
    await page.goto('/e2e/agent-conversation.html');
    await page.getByLabel('Message à l’agent').fill('Reprends le logo arrondi');
    await page.getByRole('button', { name: /Envoyer/ }).click();
    const bubble = page.locator('.agent-chat-message.user.pending');
    await expect(bubble.locator('.agent-chat-queue-cancel')).toBeVisible();
    await expect(bubble.locator('.agent-chat-send-now-btn')).toHaveCount(offered);
  });
}

test('requests stay pending without replies and assistant questions stay individually open',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 await page.addInitScript(()=>{window.fixtureMessages=Array.from({length:5},(_,i)=>({direction:'in',kind:'founder',text:`Demande ${i+1}`,at:1700000000000+i}));});
 await page.goto('/e2e/agent-conversation.html');
 await page.locator('.agent-workbench').getByRole('button',{name:'Historique',exact:true}).click();
 await expect(page.locator('.agent-chat-timeline-item.user .agent-chat-timeline-status-dot.working')).toHaveCount(5);
 await page.evaluate(()=>{window.fixtureMessages=[{direction:'in',kind:'founder',text:'Planifie',at:1},{direction:'out',kind:'reply',text:'Quel jour ?\nQuel lieu ?',at:2},{direction:'in',kind:'founder',text:'> Quel jour ?\n\nLundi',at:3}];});
 const reply=page.locator('.agent-chat-timeline-item.assistant');await expect(reply).toHaveCount(1,{timeout:8000});await expect(reply.locator('.agent-chat-timeline-status-dot.question')).toBeVisible();await expect(reply.locator('.agent-chat-unanswered')).toContainText('Quel lieu ?');await expect(reply.locator('.agent-chat-unanswered')).not.toContainText('Quel jour ?', {timeout:8000});
});

test('failed terminal submission restores text without erasing the current draft',async({page})=>{await page.goto('/e2e/agent-conversation.html');const field=page.getByLabel('Message à l’agent');await field.fill('Brouillon courant');await page.evaluate(()=>window.dispatchEvent(new CustomEvent('noyau:submit-failed',{detail:{sessionId:'test',text:'Message non transmis'}})));await expect(field).toHaveValue('Message non transmis\n\nBrouillon courant');await expect(page.getByText(/Envoi au terminal échoué/)).toBeVisible();});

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
