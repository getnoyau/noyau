// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// A long archive, as on a real machine: most entries only point at their engine's conversation. The list opens at once,
// says which agent the next closing deletes by itself, and names the conversation before one is forgotten.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
const CLI = '#!/bin/sh\nprintf "? for shortcuts\\n"\nexec cat\n';

test("a long archived list opens at once and says what the next closing deletes", async ({ browser }) => {
  test.setTimeout(180_000);
  const noyau = await startIsolatedNoyau({ claudeScript: CLI });
  try {
    await noyau.halt();
    const archives = Array.from({ length: 500 }, (_, index) => ({ id: `noyau-agent-old-${index}`, name: index ? `Helper ${index}` : "Painter", assistant: "claude", profileId: "admin", cwd: noyau.directory,
      // Two hold nothing to reopen; the oldest of them goes next.
      agentSessionId: index === 3 || index === 400 ? null : `0b6f3c1e-7a52-4f5e-9d3c-${String(index).padStart(12, "0")}`, reason: "closed", settings: {}, archivedAt: new Date(Date.now() - index * 60_000).toISOString() }));
    await fs.writeFile(path.join(noyau.directory, "agent-archives.json"), JSON.stringify(archives));
    await noyau.start();
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height } });
      context.setDefaultTimeout(45_000);
      await noyau.login(context);
      const page = await context.newPage();
      await page.goto(`${noyau.url}/`);
      if (width < 760) await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
      const list = page.locator(".agent-archives").filter({ visible: true }).first();
      await expect(list.locator("summary")).toContainText("500");
      const started = Date.now();
      await list.locator("summary").click();
      await expect(list.locator(".agent-archive-row").first()).toBeVisible();
      test.info().annotations.push({ type: "opening", description: `${width}px: ${Date.now() - started} ms` });
      console.log(`archived list of 500 opened in ${Date.now() - started} ms at ${width}px`);
      expect(Date.now() - started).toBeLessThan(3000);
      await expect(list.locator(".agent-archive-row")).toHaveCount(50);
      await expect(list.locator(".agent-archive-limit")).toContainText("Archives pleines : le prochain agent fermé supprimera «\u00a0Helper 400\u00a0», qui n'a pas de conversation.");
      expect(await auditUi(page, { scope: ".agent-archive-limit" })).toEqual([]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/archive-limit-${width}.png`, animations: "disabled" });
      await list.getByRole("button", { name: "Afficher plus (450)" }).click();
      await expect(list.locator(".agent-archive-row")).toHaveCount(100);
      expect(await auditUi(page, { scope: ".agent-archive-more" })).toEqual([]);
      await list.getByRole("button", { name: "Oublier Painter" }).click();
      await expect(page.getByRole("alertdialog")).toContainText("Sa conversation ne pourra plus être rouverte");
      await context.close();
    }
  } finally {
    await noyau.stop();
  }
});
