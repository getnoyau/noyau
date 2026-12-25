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
import { context, openProjectSettings, skipAssistant } from "./helpers/agent-isolation.mjs";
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

for (const width of [1280, 390]) for (const theme of ["dark", "light"]) test(`isolate my own agents ${width} ${theme}`, async ({ browser }) => {
  test.skip(!bwrapAvailable(), "bwrap unavailable");
  const phone = width < 760;
  const touchMin = phone ? 40 : 36;
  const ctx = await context(browser, noyau, width, theme);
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

  await openProjectSettings(page, noyau, name);
  const row = page.locator(".project-modal .project-isolation-row");
  const strict = page.getByTestId("project-strict-sandbox");
  // "General setting" says what it gives today.
  await expect(row).toContainText("dans un bac à sable");
  await expect(strict.getByRole("switch")).toBeEnabled();
  await row.scrollIntoViewIfNeeded();
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath(`own-isolation-project-${width}-${theme}.png`) });
  expect(await auditUi(page, { scope: ".project-modal", touchMin })).toEqual([]);
  await row.getByRole("button", { name: "Isolation des agents" }).click();
  await page.getByRole("option", { name: "Sur la machine" }).click();
  await expect(row).toContainText("Sur la machine");
  await expect(row).toContainText("tournent sur la machine");
  await expect(strict.getByRole("switch")).toBeDisabled();
  await expect(strict).toContainText("Réservé aux agents isolés");
  await strict.scrollIntoViewIfNeeded();
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath(`own-isolation-project-off-${width}-${theme}.png`) });
  expect(await auditUi(page, { scope: ".project-modal", touchMin })).toEqual([]);
  const { projects } = await noyau.api(ctx, "GET", "/api/projects");
  expect(projects.find((item) => item.id === project.id).agentIsolation).toBe("off");

  // Back in Administration, the card lists the projects with their own choice.
  await page.goto(`${noyau.url}/?view=admin&section=securite`);
  await expect(card.locator("div", { has: page.locator("dt", { hasText: "Projets gardés sur la machine" }) }).last()).toContainText(name);
  await waitForAnimations(page);
  await card.screenshot({ path: shotPath(`own-isolation-card-choices-${width}-${theme}.png`) });
  expect(await auditUi(page, { scope: ".own-isolation-card", touchMin })).toEqual([]);
  if (!phone) {
    await page.locator(".ny-settings-search input").first().fill("isoler mes propres", { timeout: 10_000 });
    await expect(page.getByText("Isoler mes propres agents").first()).toBeVisible();
  }
  await ctx.close();
});
