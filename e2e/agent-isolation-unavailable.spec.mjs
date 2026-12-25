// SPDX-License-Identifier: AGPL-3.0-only
// Where agents cannot be isolated (macOS, sandbox turned off): both settings say why instead of offering it.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { context, openProjectSettings, skipAssistant } from "./helpers/agent-isolation.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

let outside;
test.describe.configure({ mode: "parallel", timeout: 120_000 });
test.beforeAll(async () => { outside = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-no-isolation-")); await fs.mkdir(path.join(outside, "atlas")); });
test.afterAll(async () => { if (outside) await fs.rm(outside, { recursive: true, force: true }); });

// NOYAU_PLATFORM: the server answers as on a Mac, where there is no bubblewrap.
for (const width of [1280, 390]) test(`macOS: the settings say it is not available, and why an agent will not start ${width}`, async ({ browser }) => {
  const touchMin = width < 760 ? 40 : 36;
  const mac = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", env: { NOYAU_PLATFORM: "darwin" } });
  try {
    const ctx = await context(browser, mac, width, "dark");
    const { project } = await mac.api(ctx, "POST", "/api/projects", { name: "Atlas", rootPath: path.join(outside, "atlas") });
    const page = await ctx.newPage();
    await page.goto(`${mac.url}/?view=admin&section=securite`);
    await skipAssistant(page);
    const card = page.locator(".own-isolation-card");
    await expect(card.getByRole("switch")).toBeDisabled({ timeout: 30_000 });
    await expect(card).toContainText("Pas encore disponible sur macOS");
    await expect(card).not.toContainText("bubblewrap");
    await waitForAnimations(page);
    await card.screenshot({ path: shotPath(`own-isolation-mac-card-${width}.png`) });
    expect(await auditUi(page, { scope: ".own-isolation-card", touchMin })).toEqual([]);

    await openProjectSettings(page, mac, "Atlas");
    const row = page.locator(".project-modal .project-isolation-row");
    await expect(row).toContainText("Pas encore disponible sur macOS");
    await expect(row.getByRole("button")).toBeDisabled();
    await expect(page.getByTestId("project-strict-sandbox").getByRole("switch")).toBeDisabled();
    await row.scrollIntoViewIfNeeded();
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`own-isolation-mac-project-${width}.png`) });
    expect(await auditUi(page, { scope: ".project-modal", touchMin })).toEqual([]);

    // A choice made elsewhere (data moved from Linux): said, and can be lifted.
    await mac.api(ctx, "PATCH", `/api/projects/${project.id}`, { agentIsolation: "on" });
    await openProjectSettings(page, mac, "Atlas");
    const alert = page.locator(".project-modal").getByRole("alert");
    await expect(alert).toContainText("ne démarreront pas");
    await alert.scrollIntoViewIfNeeded();
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`own-isolation-mac-stuck-${width}.png`) });
    expect(await auditUi(page, { scope: ".project-modal", touchMin })).toEqual([]);
    await row.getByRole("button", { name: "Isolation des agents" }).click();
    await page.getByRole("option", { name: "Sur la machine" }).click();
    await expect(alert).toHaveCount(0);
    await ctx.close();
  } finally { await mac.stop(); }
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
