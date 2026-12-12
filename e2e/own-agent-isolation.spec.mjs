// SPDX-License-Identifier: AGPL-3.0-only
// "Isolate my own agents": the switch in Administration > Security, a project's own choice and the agent's badge,
// on an isolated server, at desktop and phone widths, both themes.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { bwrapAvailable } from "../apps/server/sandbox.js";

// The harness keeps its data in the home folder: the project and the engine live elsewhere, as the sandbox hides that data.
let noyau, outside;
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  outside = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-own-isolation-"));
  const engine = path.join(outside, "fake-claude");
  await fs.writeFile(engine, "#!/bin/sh\nexec cat\n", { mode: 0o755 });
  await fs.mkdir(path.join(outside, "atlas"));
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", env: { CLAUDE_BIN: engine } });
});
test.afterAll(async () => { await noyau?.stop(); if (outside) await fs.rm(outside, { recursive: true, force: true }); });

async function context(browser, width, theme) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: width < 760 ? 844 : 900 }, hasTouch: width < 760, colorScheme: theme });
  await noyau.login(ctx);
  await seedStorage(ctx, { lang: null });
  await noyau.api(ctx, "PATCH", "/api/profiles/admin", { theme: theme === "light" ? "light" : "noyau" });
  return ctx;
}
const skipAssistant = async (page) => {
  const skip = page.getByRole("button", { name: "Passer l'assistant" });
  if (await skip.isVisible({ timeout: 5_000 }).catch(() => false)) await skip.click();
};

for (const width of [1280, 390]) for (const theme of ["dark", "light"]) test(`isolate my own agents ${width} ${theme}`, async ({ browser }) => {
  test.skip(!bwrapAvailable(), "bwrap unavailable");
  const phone = width < 760;
  const touchMin = phone ? 40 : 36;
  const ctx = await context(browser, width, theme);
  await noyau.api(ctx, "PUT", "/api/system/agent-isolation", { enabled: false });

  const page = await ctx.newPage();
  await page.goto(`${noyau.url}/?view=admin&section=securite`);
  await skipAssistant(page);
  const card = page.locator(".own-isolation-card");
  const toggle = card.getByRole("switch", { name: "Isoler mes propres agents" });
  await expect(toggle).not.toBeChecked({ timeout: 30_000 });
  await expect(card).toContainText("Docker, sudo");
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme === "light" ? "light" : "noyau");
  await toggle.click();
  await expect(toggle).toBeChecked();
  await card.scrollIntoViewIfNeeded();
  await waitForAnimations(page);
  await card.screenshot({ path: shotPath(`own-isolation-card-${width}-${theme}.png`) });
  expect(await auditUi(page, { scope: ".own-isolation-card", touchMin, ignore: [".ny-switch"] })).toEqual([]);

  const name = `Atlas ${width} ${theme}`;
  const { project } = await noyau.api(ctx, "POST", "/api/projects", { name, rootPath: path.join(outside, "atlas") });
  const { session } = await noyau.api(ctx, "POST", "/api/sessions", { name: "Refonte du paiement", assistant: "claude", projectId: project.id, cwd: path.join(outside, "atlas") });
  await page.goto(`${noyau.url}/?session=${session.id}`);
  const badge = page.locator(".isolated-badge");
  await expect(badge).toBeVisible({ timeout: 30_000 });
  await expect(badge).toHaveText("Isolé");
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath(`own-isolation-badge-${width}-${theme}.png`) });
  expect(await auditUi(page, { scope: ".terminal-identity", touchMin })).toEqual([]);

  await page.goto(`${noyau.url}/?view=projects`);
  // The sidebar lists the project too, with its agent.
  await page.getByRole("button", { name: new RegExp(`${name}.*\\d module`) }).click({ timeout: 30_000 });
  if (phone) {
    await page.locator(".pw-head-more:visible").first().click();
    await page.getByRole("button", { name: "Éditer", exact: true }).last().click();
  } else {
    await page.locator(".pw-head-desk", { hasText: "Éditer" }).first().click();
  }
  const row = page.locator(".project-modal .project-isolation-row");
  await row.scrollIntoViewIfNeeded();
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath(`own-isolation-project-${width}-${theme}.png`) });
  expect(await auditUi(page, { scope: ".project-modal", touchMin })).toEqual([]);
  await row.getByRole("button", { name: "Isolation des agents" }).click();
  await page.getByRole("option", { name: "Sur la machine" }).click();
  await expect(row).toContainText("Sur la machine");
  const { projects } = await noyau.api(ctx, "GET", "/api/projects");
  expect(projects.find((item) => item.id === project.id).agentIsolation).toBe("off");
  await ctx.close();
});

test("without the sandbox the switch is off limits and says why", async ({ browser }) => {
  const bare = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", env: { NOYAU_SANDBOX: "0" } });
  try {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 } });
    await bare.login(ctx);
    const page = await ctx.newPage();
    await page.goto(`${bare.url}/?view=admin&section=securite`);
    await skipAssistant(page);
    const card = page.locator(".own-isolation-card");
    await expect(card.getByRole("switch")).toBeDisabled({ timeout: 30_000 });
    await expect(card).toContainText("NOYAU_SANDBOX=0");
    await ctx.close();
  } finally { await bare.stop(); }
});
