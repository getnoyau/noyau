// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Réponse en cours d'écriture : seuls les blocs qui arrivent apparaissent en fondu.
async function open(page, status) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript((status) => {
    localStorage.setItem("noyau:lang", "fr");
    window.fixtureStatus = status;
    window.fixtureMessages = [
      { direction: "in", kind: "founder", text: "Analyse le module de paiement", at: 1700000000000 },
      { direction: "out", kind: "reply", text: "Premier constat : le module est sain.", at: 1700000001000 },
    ];
  }, status);
  await page.goto("/e2e/agent-conversation-themed.html?theme=noyau");
  await expect(page.locator(".agent-chat-markdown p").filter({ hasText: "Premier constat" })).toBeVisible();
  await page.evaluate(() => {
    window.faded = [];
    new MutationObserver((records) => {
      for (const record of records) if (record.target.classList?.contains("ny-stream-in")) window.faded.push(record.target.textContent.trim());
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
  });
}

const grow = (page) => page.evaluate(() => {
  window.fixtureMessages = [window.fixtureMessages[0], { ...window.fixtureMessages[1], text: "Premier constat : le module est sain.\n\nDeuxième constat : les remboursements manquent de tests.\n\n- Ajouter un test\n- Relancer la suite" }];
});

test("pendant l'écriture, les nouveaux blocs arrivent en fondu, pas les anciens", async ({ page }) => {
  await open(page, "working");
  await expect(page.locator(".agent-chat-markdown[data-streaming]")).toHaveCount(1);
  await grow(page);
  await expect(page.locator(".agent-chat-markdown p").filter({ hasText: "Deuxième constat" })).toBeVisible({ timeout: 15000 });
  await expect.poll(() => page.evaluate(() => window.faded)).toEqual(expect.arrayContaining([expect.stringContaining("Deuxième constat"), expect.stringContaining("Ajouter un test")]));
  expect(await page.evaluate(() => window.faded.some((text) => text.startsWith("Premier constat")))).toBe(false);
  // La classe disparaît après l'animation : pas d'état résiduel.
  await expect(page.locator(".ny-stream-in")).toHaveCount(0);
});

test("agent au repos : aucun fondu, la réponse se met à jour directement", async ({ page }) => {
  await open(page, "idle");
  await expect(page.locator(".agent-chat-markdown[data-streaming]")).toHaveCount(0);
  await grow(page);
  await expect(page.locator(".agent-chat-markdown p").filter({ hasText: "Deuxième constat" })).toBeVisible({ timeout: 15000 });
  expect(await page.evaluate(() => window.faded)).toEqual([]);
});
