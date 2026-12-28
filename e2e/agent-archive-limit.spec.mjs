// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// The archive is nearly full: the list says what happens past the limit, and a saved conversation is named before deletion.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
const CLI = '#!/bin/sh\nprintf "? for shortcuts\\n"\nexec cat\n';

test("the archived agents list warns near its limit and names a saved conversation before deleting it", async ({ browser }) => {
  test.setTimeout(180_000);
  const noyau = await startIsolatedNoyau({ claudeScript: CLI });
  try {
    await noyau.halt();
    const archives = Array.from({ length: 90 }, (_, index) => ({ id: `noyau-agent-old-${index}`, name: index ? `Helper ${index}` : "Painter", assistant: "claude", profileId: "admin", cwd: noyau.directory, hasHistory: index === 0, reason: "closed", settings: {}, archivedAt: new Date(Date.now() - index * 60_000).toISOString() }));
    await fs.writeFile(path.join(noyau.directory, "agent-archives.json"), JSON.stringify(archives));
    await noyau.start();
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
    context.setDefaultTimeout(45_000);
    await noyau.login(context);
    const page = await context.newPage();
    await page.goto(`${noyau.url}/`);
    const list = page.locator(".agent-archives").filter({ visible: true }).first();
    await list.locator("summary").click();
    await expect(list.locator(".agent-archive-limit")).toContainText("90 agents archivés. Au-delà de 100");
    expect(await auditUi(page, { scope: ".agent-archive-limit" })).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/archive-limit-1280.png`, animations: "disabled" });
    await list.getByRole("button", { name: "Oublier Painter" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("et sa conversation enregistrée");
    await context.close();
  } finally {
    await noyau.stop();
  }
});
