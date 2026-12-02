// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

const old = [
  { direction: "in", kind: "founder", text: "Peux-tu vérifier le déploiement ?", at: 1700000000000 },
  { direction: "out", kind: "reply", text: "Je regarde les journaux du service.", at: 1700000001000 },
];
const fresh = [...old,
  { direction: "out", kind: "reply", text: "Le service redémarre correctement, les journaux sont propres.", at: 1700000600000, final: true },
  { direction: "in", kind: "founder", text: "Parfait, merci.", at: 1700000700000 },
];

// Copie locale ancienne (au retour sur une conversation pas relue) et API ralentie.
async function openStale(page, { delay, messages }) {
  await page.addInitScript(({ old, messages, delay }) => {
    localStorage.setItem("noyau:lang", "fr");
    localStorage.setItem("noyau:conversations:default", JSON.stringify({ test: { messages: old, available: true, limit: 60, total: old.length, savedAt: Date.now() - 3600_000 } }));
    window.fixtureConversationDelay = delay;
    window.fixtureMessages = messages;
  }, { old, messages, delay });
  await page.goto("/e2e/agent-conversation.html");
}

for (const [name, viewport] of [["bureau", { width: 1280, height: 800 }], ["telephone", { width: 390, height: 844 }]]) {
  test(`resynchronisation visible puis nouveaux messages (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openStale(page, { delay: 2500, messages: fresh });
    const feed = page.locator(".agent-chat-feed");
    await expect(feed.getByText("Je regarde les journaux du service.", { exact: true })).toBeVisible();
    const pill = page.getByRole("status").filter({ hasText: "Mise à jour de la conversation…" });
    await expect(pill).toBeVisible();
    await expect(page.locator(".agent-chat-resync-bar")).toBeVisible();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `.data/captures/resync-pendant-${name}.png` });
    const news = page.getByRole("status").filter({ hasText: "2 nouveaux messages" });
    await expect(news).toBeVisible({ timeout: 5000 });
    await expect(page.locator(".agent-chat-resync-bar")).toHaveCount(0);
    await expect(feed.getByText("Parfait, merci.")).toBeVisible();
    await page.screenshot({ path: `.data/captures/resync-apres-${name}.png` });
    await news.click();
    await expect(news).toHaveCount(0);
  });
}

test("rien de nouveau : « À jour » bref puis disparition", async ({ page }) => {
  await openStale(page, { delay: 1200, messages: old });
  await expect(page.getByText("Mise à jour de la conversation…")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "À jour" })).toBeVisible({ timeout: 4000 });
  await expect(page.locator(".agent-chat-resync")).toHaveCount(0, { timeout: 4000 });
});

test("copie ancienne : seule la fin du fil est redemandée", async ({ page }) => {
  await openStale(page, { delay: 50, messages: old });
  await expect.poll(() => page.evaluate(() => window.conversationUrls?.[0] || "")).toContain("limit=20");
});

test("réponse rapide sans nouveauté : aucun indicateur qui clignote", async ({ page }) => {
  await openStale(page, { delay: 0, messages: old });
  await expect(page.locator(".agent-chat-feed").getByText("Je regarde les journaux du service.", { exact: true })).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.locator(".agent-chat-resync")).toHaveCount(0);
});
