// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";

const T = 1700000000000;
const call = (id, kind, title, at, extra = {}) => ({ id, kind, name: kind === "command" ? "Bash" : "Edit", title, status: "ok", exitCode: kind === "command" ? 0 : null, at, endedAt: at + 2000, hasDiff: false, ...extra });
export const turnTools = [
  call("c1", "command", "npm test", T + 5000),
  call("c2", "read", "src/total.js", T + 8000),
  call("c3", "edit", "total.js", T + 12000, { changes: [{ path: "/w/src/total.js", added: 3, removed: 1 }] }),
  call("c4", "command", "npm run build", T + 20000, { status: "error", exitCode: 2 }),
  call("c5", "command", "npm test", T + 200000),
  call("d1", "command", "git push", T + 400000),
];
export const turnMessages = [
  { direction: "in", kind: "founder", text: "Corrige le calcul du total", at: T },
  { direction: "out", kind: "reply", final: false, text: "Je lance d'abord les tests.", at: T + 4000 },
  { direction: "out", kind: "reply", final: false, text: "Le build casse, je corrige l'import.", at: T + 25000 },
  { direction: "out", kind: "reply", text: "Corrigé : le total ignore maintenant les lignes vides.", at: T + 245000 },
  { direction: "in", kind: "founder", text: "Pousse", at: T + 390000 },
  { direction: "out", kind: "reply", text: "Poussé sur main.", at: T + 405000 },
];

for (const [name, width, height] of [["bureau", 1280, 900], ["telephone", 390, 844]]) {
  test(`finished turn folded into one line (${name})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(({ tools, messages }) => {
      localStorage.setItem("noyau:lang", "fr");
      window.fixtureStatus = "idle";
      window.fixtureMessages = messages;
      window.fixtureExtra = { tools };
    }, { tools: turnTools, messages: turnMessages });
    await page.goto("/e2e/agent-conversation-themed.html?theme=noyau");
    const fold = page.locator(".ny-turn-fold");
    await expect(fold).toHaveCount(1);
    const toggle = fold.getByRole("button");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toContainText("A travaillé 4 min 05");
    await expect(toggle).toContainText("3 commandes · 1 fichier modifié · 1 lecture · 2 notes");
    await expect(toggle).toContainText("1 échec");
    await expect(page.locator(".agent-chat-feed").getByText("Je lance d'abord les tests.")).toHaveCount(0);
    await expect(page.locator(".agent-chat-feed").getByText("Corrigé : le total ignore maintenant les lignes vides.")).toBeVisible();
    // The last turn stays unfolded.
    await expect(page.locator(".tool-group")).toHaveCount(1);
    await page.locator(".agent-chat-layout").screenshot({ path: shotPath(`affichage-apres-tours-${name}.png`) });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".agent-chat-feed").getByText("Je lance d'abord les tests.")).toBeVisible();
    await expect(page.locator(".tool-group")).toHaveCount(3);
    await toggle.click();
    await expect(page.locator(".agent-chat-feed").getByText("Je lance d'abord les tests.")).toHaveCount(0);
  });
}

test("searching the thread unfolds the turns", async ({ page }) => {
  await page.addInitScript(({ tools, messages }) => { localStorage.setItem("noyau:lang", "fr"); window.fixtureStatus = "idle"; window.fixtureMessages = messages; window.fixtureExtra = { tools }; }, { tools: turnTools, messages: turnMessages });
  await page.goto("/e2e/agent-conversation-themed.html?theme=noyau");
  await expect(page.locator(".ny-turn-fold")).toHaveCount(1);
  await page.locator(".agent-chat-feed").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  await expect(page.locator(".ny-turn-fold")).toHaveCount(0);
  await expect(page.locator(".agent-chat-feed").getByText("Je lance d'abord les tests.")).toBeVisible();
});
