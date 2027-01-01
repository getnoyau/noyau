// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { shotPath } from "./helpers/shots.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// Agents that have finished archive themselves: one setting per account, and an archived list that says why each one left.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
const CLI = '#!/bin/sh\nprintf "❯ \\n? for shortcuts\\n"\nexec cat\n';
const HOUR_MS = 60 * 60_000;
const VIEWPORTS = [[1280, 800], [390, 844]];

test("the setting is kept by the account, the archived list says why, and a draft is reported", async ({ browser }) => {
  test.setTimeout(180_000);
  const noyau = await startIsolatedNoyau({ claudeScript: CLI });
  const open = async (width, height, address) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height } });
    context.setDefaultTimeout(45_000);
    await noyau.login(context);
    const page = await context.newPage();
    await page.goto(`${noyau.url}${address}`);
    return { context, page };
  };
  try {
    await noyau.halt();
    const archive = (id, name, details, hours) => ({ id: `noyau-agent-${id}`, name, assistant: "claude", profileId: "admin", cwd: noyau.directory, agentSessionId: "0b6f3c1e-7a52-4f5e-9d3c-000000000001", settings: {}, archivedAt: new Date(Date.now() - hours * HOUR_MS).toISOString(), ...details });
    await fs.writeFile(path.join(noyau.directory, "agent-archives.json"), JSON.stringify([
      archive("three", "Landing page review", { reason: "inactive", inactiveDays: 3 }, 1),
      archive("one", "Tests of the calendar", { reason: "inactive", inactiveDays: 1 }, 2),
      archive("lead", "Banner fix", { reason: "closed", closedBy: "Coordinator of the release" }, 3),
      archive("hand", "Closed by hand", { reason: "closed" }, 4),
    ]));
    await noyau.start();

    for (const [index, [width, height]] of VIEWPORTS.entries()) {
      const { context, page } = await open(width, height, "/?view=settings&section=agents&lang=en");
      const row = page.locator("#reglages-agents .setting-select-row").filter({ hasText: "Archive finished agents" });
      const select = row.getByRole("combobox").or(row.getByRole("button")).first();
      await expect(select).toContainText(index ? "After 3 days" : "Automatic");
      await row.scrollIntoViewIfNeeded();
      expect(await auditUi(page, { scope: "#reglages-agents" })).toEqual([]);
      await page.screenshot({ path: shotPath(`auto-archive-setting-${width}.png`, SHOTS), animations: "disabled" });
      await select.click();
      await expect(page.getByRole("option")).toHaveText(["Automatic", "After 1 day", "After 3 days", "After 7 days", "Off"]);
      await page.screenshot({ path: shotPath(`auto-archive-choices-${width}.png`, SHOTS), animations: "disabled" });
      await page.getByRole("option", { name: index ? "Off" : "After 3 days" }).click();
      await expect(select).toContainText(index ? "Off" : "After 3 days");
      await expect.poll(async () => JSON.parse(await fs.readFile(path.join(noyau.directory, "profiles.json"), "utf8")).admin.agentAutoArchive).toBe(index ? "off" : "3");
      await context.close();
    }

    for (const [width, height] of VIEWPORTS) {
      const { context, page } = await open(width, height, "/?lang=en");
      if (width < 760) await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
      else {
        await page.getByRole("navigation", { name: "Views" }).getByRole("button").click();
        await page.getByRole("menuitem", { name: "Archived agents" }).click();
      }
      const list = page.locator(width < 760 ? ".agent-archives" : ".agent-archives.is-flat").filter({ visible: true }).first();
      if (width < 760) await list.locator("summary").click();
      const row = (name) => list.locator(".agent-archive-row").filter({ hasText: name });
      await expect(row("Landing page review").locator(".agent-archive-reason")).toHaveText("Archived after 3 days without activity");
      await expect(row("Tests of the calendar").locator(".agent-archive-reason")).toHaveText("Archived after 1 day without activity");
      await expect(row("Banner fix").locator(".agent-archive-reason")).toHaveText("Closed by Coordinator of the release");
      await expect(row("Closed by hand").locator(".agent-archive-reason")).toHaveCount(0);
      expect(await auditUi(page, { scope: ".agent-archives" })).toEqual([]);
      await list.scrollIntoViewIfNeeded();
      await page.screenshot({ path: shotPath(`auto-archive-list-${width}.png`, SHOTS), animations: "disabled" });
      if (width < 760) {
        await row("Tests of the calendar").locator(".agent-archive-restore").click();
        await expect.poll(async () => JSON.parse(await fs.readFile(path.join(noyau.directory, "agent-archives.json"), "utf8")).map((item) => item.name)).toEqual(["Landing page review", "Banner fix", "Closed by hand"]);
      }
      await context.close();
    }

    // Only the id leaves the device.
    const { context, page } = await open(1280, 800, "/?lang=en");
    await page.evaluate(() => {
      const profile = localStorage.getItem("noyau:profile") || "admin";
      localStorage.setItem(`noyau:conversation-draft:${encodeURIComponent(location.origin)}:${encodeURIComponent(profile)}:noyau-agent-drafted`, JSON.stringify({ draft: "half a private sentence", attachments: [] }));
    });
    await page.evaluate((key) => localStorage.setItem(key, "1"), "noyau:drafts-reported:admin");
    await page.reload();
    const reported = () => fs.readFile(path.join(noyau.directory, "unsent-drafts.json"), "utf8").catch(() => "");
    await expect.poll(reported).toContain("noyau-agent-drafted");
    expect(await reported()).not.toContain("private");
    await context.close();
  } finally {
    await noyau.stop();
  }
});
