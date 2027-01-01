// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from '@playwright/test';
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
 await page.locator('input[type=file]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('png') });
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

test('requests stay pending without replies and assistant questions stay individually open',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 await page.addInitScript(()=>{window.fixtureMessages=Array.from({length:5},(_,i)=>({direction:'in',kind:'founder',text:`Demande ${i+1}`,at:1700000000000+i}));});
 await page.goto('/e2e/agent-conversation.html');
 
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
