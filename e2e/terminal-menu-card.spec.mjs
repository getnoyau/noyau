// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

const open = async (page, { width, theme, menu, lang = "en" }) => {
  await page.setViewportSize({ width, height: 860 });
  await page.addInitScript((status) => {
    window.fixtureAssistant = "codex";
    window.fixtureMessages = [{ direction: "in", text: "Export the logo as SVG and PNG", at: new Date().toISOString() }];
    window.fixtureSession = { agentStatus: status };
    window.fixtureApi = (url, options) => {
      if (!url.endsWith("/composer")) return null;
      window.composerCalls = [...(window.composerCalls || []), { url, method: options?.method }];
      if (window.fixtureComposerError) throw new Error(window.fixtureComposerError);
      return { ok: true };
    };
  }, { state: "waiting", label: "Menu open in the terminal", menu, ...(menu.canClose ? {} : { blocked: true }) });
  await page.goto(`/e2e/agent-conversation-themed.html?lang=${lang}&theme=${theme}`);
  return page.locator(".terminal-menu-card");
};

for (const [width, theme] of [[1280, "noyau"], [390, "noyau"], [1280, "light"], [390, "light"]]) {
  test(`Codex menu over the composer: the thread says so and closes it (${width}px, ${theme})`, async ({ page }) => {
    const card = await open(page, { width, theme, menu: { kind: "agents", canClose: true } });
    await expect(card).toContainText("Codex's agent list is open in the terminal");
    await expect(page.getByText("is waiting for a reply")).toHaveCount(0);
    await expect(page.locator(".agent-chat-progress.working")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".terminal-menu-card" })).toEqual([]);
    await page.screenshot({ path: shotPath(`terminal-menu-${width}-${theme}.png`) });
    await page.evaluate(() => { window.fixtureComposerError = "The menu is still open. Close it in the terminal."; });
    await card.getByRole("button", { name: "Back to the conversation" }).click();
    await expect(card).toContainText("The menu is still open.");
    await page.evaluate(() => { window.fixtureComposerError = ""; });
    await card.getByRole("button", { name: "Back to the conversation" }).click();
    await expect(card).toHaveCount(0);
    expect(await page.evaluate(() => window.composerCalls.at(-1))).toEqual({ url: "/api/sessions/test/composer", method: "POST" });
  });
}

for (const [width, lang] of [[1280, "en"], [390, "en"], [390, "en-XA"]]) {
  test(`menu only the person can close: the card opens the terminal (${width}px, ${lang})`, async ({ page }) => {
    const card = await open(page, { width, theme: "noyau", lang, menu: { kind: "agents", canClose: false } });
    await expect(card.getByRole("button")).toHaveCount(1);
    expect(await auditUi(page, { scope: ".terminal-menu-card" })).toEqual([]);
    await page.screenshot({ path: shotPath(`terminal-menu-locked-${width}-${lang}.png`) });
    await card.getByRole("button").click();
    expect(await page.evaluate(() => window.terminal)).toBe(true);
  });
}
