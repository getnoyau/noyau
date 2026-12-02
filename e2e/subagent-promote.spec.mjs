// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

const now = () => new Date().toISOString();
const fixture = (extra = "") => `
  window.fixtureExtra = { subagents: [
    { id: "abc123", description: "Corrige le test", type: "general-purpose", running: true, interrupted: false, updatedAt: "${now()}", lastTool: "Edit", lastText: "Je corrige src/a.js" },
    { id: "def456", description: "Relis la doc", type: "general-purpose", running: false, interrupted: false, updatedAt: "${now()}", lastTool: null, lastText: "Doc relue." },
  ] };
  window.navigations = [];
  window.addEventListener("noyau:native-navigation", (event) => window.navigations.push(event.detail.session));
  ${extra}`;

const openList = async (page, { width = 1280, theme = null, extra = "" } = {}) => {
  await page.setViewportSize({ width, height: 844 });
  await page.addInitScript(fixture(extra));
  await page.goto(theme ? `/e2e/agent-conversation-themed.html?theme=${theme}` : "/e2e/agent-conversation.html");
  const details = page.locator(".agent-chat-subagents");
  await expect(details).toBeVisible();
  await details.locator("summary").click();
  return details;
};

test("running subagent: Basculer asks in place, then promotes and opens the new agent", async ({ page }) => {
  const details = await openList(page);
  const running = details.locator("li.running");
  await running.getByRole("button", { name: "Basculer en agent Noyau" }).click();
  const confirm = running.getByRole("group", { name: "Basculer en agent Noyau" });
  await expect(confirm).toContainText("« Agent » est prévenu de ne plus l'attendre");
  expect(await page.evaluate(() => window.promoted || [])).toEqual([]);
  await confirm.getByRole("button", { name: "Annuler" }).click();
  await expect(confirm).toHaveCount(0);
  await running.getByRole("button", { name: "Basculer en agent Noyau" }).click();
  await running.getByRole("button", { name: "Basculer", exact: true }).click();
  await expect(running.getByRole("status")).toHaveText("Contexte complet repris dans « Corrige le test ». Le sous-agent d'origine peut encore finir de son côté.");
  expect(await page.evaluate(() => window.promoted)).toEqual([{ url: "/api/sessions/test/subagents/abc123/promote", method: "POST" }]);
  expect(await page.evaluate(() => window.navigations)).toEqual(["promoted-1"]);
});

test("finished subagent offers Continuer, and an error keeps the confirm open", async ({ page }) => {
  const details = await openList(page, { extra: 'window.fixturePromoteError = "Sous-agent introuvable.";' });
  const finished = details.locator("li:not(.running)");
  await finished.getByRole("button", { name: "Continuer dans un agent Noyau" }).click();
  await expect(finished).toContainText("repart du travail de ce sous-agent");
  await finished.getByRole("button", { name: "Continuer", exact: true }).click();
  await expect(finished.getByRole("alert")).toHaveText("Sous-agent introuvable.");
  await expect(finished.getByRole("button", { name: "Continuer", exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.navigations)).toEqual([]);
});

test("read-only viewers do not get the button", async ({ page }) => {
  const details = await openList(page, { extra: "window.fixtureSession = { canEdit: false, canDrive: false };" });
  await expect(details.locator("li")).toHaveCount(2);
  await expect(details.getByRole("button", { name: /agent Noyau/ })).toHaveCount(0);
});

for (const theme of ["noyau", "light"]) for (const width of [1280, 390]) {
  test(`promote button and confirm pass the UI audit (${theme}, ${width}px)`, async ({ page }) => {
    const details = await openList(page, { width, theme });
    const touchMin = width < 760 ? 40 : 24;
    expect(await auditUi(page, { scope: ".agent-chat-subagents", touchMin })).toEqual([]);
    await details.locator("li.running").getByRole("button", { name: "Basculer en agent Noyau" }).click();
    expect(await auditUi(page, { scope: ".agent-chat-subagents", touchMin })).toEqual([]);
  });
}
