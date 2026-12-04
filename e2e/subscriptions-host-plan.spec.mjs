// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT } from "./helpers/devices.mjs";

// Gemini CLI signed in on the machine itself: its plan is picked by hand and shows as a badge on the engine card.
let noyau, tools;
test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  tools = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-gemini-bin-"));
  await fs.writeFile(path.join(tools, "gemini"), "#!/bin/sh\necho 0.30.0\n", { mode: 0o700 });
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", env: { GEMINI_API_KEY: "isolated-test-only", PATH: `${tools}:/usr/bin:/bin` } });
});
test.afterAll(async () => { await noyau?.stop(); if (tools) await fs.rm(tools, { recursive: true, force: true }); });

test("PC Gemini: plan picked by hand, badge on the engine card", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: DESKTOP_VIEWPORT });
  await noyau.login(context);
  await expect.poll(async () => (await noyau.api(context, "GET", "/api/subscriptions")).items.some((item) => item.key === "gemini:primary"), { timeout: 30_000 }).toBe(true);
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=settings&section=moteurs`);
  const card = page.locator("#abonnements");
  const row = card.locator('[data-key="gemini:primary"]');
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.getByRole("combobox").selectOption({ label: "Google AI Pro" });
  await expect(row).toContainText("Google AI Pro");
  await expect.poll(async () => (await noyau.api(context, "GET", "/api/subscriptions")).items.find((item) => item.key === "gemini:primary").manualPlan).toBe("google_ai_pro");
  const { engines } = await noyau.api(context, "GET", "/api/engine-registry");
  expect(engines.find((engine) => engine.id === "gemini").auth.plan).toMatchObject({ id: "google_ai_pro", manual: true });
  expect(await auditUi(page, { scope: "#abonnements" })).toEqual([]);
  await context.close();
});
