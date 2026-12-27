// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// Administration > Storage and backups on an isolated server: the destination is a throwaway folder.
let noyau;
let disk;
let home;

test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => {
  disk = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-backup-e2e-")));
  // A home of its own, so that engine folders are not mixed into the data folder a restore replaces.
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-backup-home-")));
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", env: { HOME: home } });
});
test.afterAll(async () => {
  await noyau?.stop();
  await fs.rm(disk, { recursive: true, force: true });
  await fs.rm(home, { recursive: true, force: true });
});

async function open(browser, viewport) {
  // A service worker taking over reloads the page in the middle of the setup.
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport, hasTouch: viewport.width < 760 });
  await noyau.login(context);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${noyau.url}/?view=admin&section=stockage&lang=en`);
  const section = page.locator("#reglages-stockage");
  await expect(section.getByText("Not in the backup")).toBeVisible();
  // Pictures of the window only. A picture of more than the window resizes the page, and the settings shell then rebuilds
  // the section as for a phone, dropping the open preview. The section outgrows any window once the disk scan is in.
  const shot = async (file) => {
    await section.getByRole("heading", { name: "Restore", exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: file });
  };
  return { context, page, section, errors, shot };
}
const audit = (page) => auditUi(page, { scope: "#reglages-stockage" });

test("set up, back up, preview and prepare a restore on a computer", async ({ browser }, info) => {
  const { context, page, section, errors, shot } = await open(browser, { width: 1280, height: 1800 });
  await section.getByLabel("Backup folder").first().fill(disk);
  await section.getByRole("button", { name: "Continue" }).click();
  await expect(section.getByText("Same disk as your data")).toBeVisible();
  const key = (await section.locator(".xp-copy pre").innerText()).trim();
  const asked = await section.getByText(/Type group \d of the key/).innerText();
  expect(await audit(page)).toEqual([]);
  await shot(info.outputPath("recovery-key.png"));
  await section.getByLabel(/Type group/).fill(key.split("-")[Number(asked.match(/\d/)[0]) - 1]);
  await section.getByRole("button", { name: "Turn on backup" }).click();
  await expect(section.getByText("Complete", { exact: true })).toBeVisible({ timeout: 60_000 });
  await section.getByRole("radio", { name: "Custom" }).click();
  await expect(section.getByRole("switch", { name: "Attachments" })).toBeVisible();
  // The backups are listed directly; restoring stays behind one button.
  await expect(section.getByRole("list", { name: "Version" }).getByRole("button")).toHaveCount(1);
  await expect(section.getByRole("button", { name: "Preview" })).toBeHidden();
  await shot(info.outputPath("configured.png"));
  await section.getByRole("button", { name: "Restore…" }).click();
  await section.getByRole("button", { name: "Preview" }).click();
  await expect(section.getByText(/files to add/)).toBeVisible();
  expect(await audit(page)).toEqual([]);
  await shot(info.outputPath("preview.png"));
  await section.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(section.getByText("Restore ready")).toBeVisible();
  expect(await audit(page)).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

test("the same screens on a phone", async ({ browser }, info) => {
  const { context, page, section, errors, shot } = await open(browser, { width: 390, height: 1800 });
  await expect(section.getByText("Restore ready")).toBeVisible();
  expect(await audit(page)).toEqual([]);
  await shot(info.outputPath("phone-pending.png"));
  await section.getByRole("button", { name: "Cancel" }).first().click();
  await expect(section.getByText("Restore ready")).toBeHidden();
  expect(await audit(page)).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

test("after a restore, outgoing actions wait for the person and what was replaced can be deleted", async ({ browser }, info) => {
  const first = await open(browser, { width: 1280, height: 1800 });
  await first.section.getByRole("button", { name: "Restore…" }).click();
  await first.section.getByRole("radio", { name: "File", exact: true }).click();
  await first.section.getByLabel("Search a file").fill("profiles.json");
  await first.section.getByRole("button", { name: "Preview" }).click();
  await first.section.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(first.section.getByText("Restore ready")).toBeVisible();
  await first.context.close();
  await noyau.halt();
  await noyau.start();
  for (const viewport of [{ width: 390, height: 1800 }, { width: 1280, height: 1800 }]) {
    const { context, page, section, errors, shot } = await open(browser, viewport);
    await expect(section.getByText("Outgoing actions paused")).toBeVisible();
    await expect(section.getByText(/Set aside by a restore/)).toBeVisible();
    await section.getByText("Not in the backup").click();
    expect(await audit(page)).toEqual([]);
    await shot(info.outputPath(`restored-${viewport.width}.png`));
    if (viewport.width > 760) {
      await section.getByRole("button", { name: "Delete", exact: true }).click();
      await section.getByRole("button", { name: "Delete for good" }).click();
      await expect(section.getByText(/Set aside by a restore/)).toBeHidden();
      await section.getByRole("button", { name: "Turn on", exact: true }).click();
      await expect(section.getByText("Outgoing actions paused")).toBeHidden();
    }
    expect(errors).toEqual([]);
    await context.close();
  }
});
