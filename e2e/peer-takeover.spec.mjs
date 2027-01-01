// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// The takeover screens: the screen and the server are real, the group and what it holds are made up.
let noyau;
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

const at = "2026-12-28T10:00:00.000Z";
const base = { destinations: [], received: [], window: { open: false, request: null }, pairing: { state: "none" }, receiving: true, addresses: ["192.168.1.20:4383"], waiting: "", group: null, offers: [], standby: null, takeover: null };
const offer = { groupId: "group-1", active: "Laptop in the office", epoch: 1, standby: false, copy: { at, status: "complete", failed: 0 } };
const survey = { groupId: "group-1", epoch: 1, active: { name: offer.active, answers: false, leading: false }, copy: { name: "kept", at, status: "complete", failed: 0 }, partial: { name: "newer", at, status: "partial", failed: 3 }, newer: [{ name: "Attic server with a rather long name", at }], engines: ["claude", "codex"], ownData: false, apart: null };
const standby = { groupId: "group-1", epoch: 2, by: "Desktop", since: at, apart: { known: true, since: at, count: 3, skipped: 1, folder: "/home/owner/noyau/.data/backup/apart-2026-12-28T10-00-00-000Z",
  files: [{ r: "project:p1", p: "a/rather/deeply/nested/folder/with-a-long-file-name-that-wraps.md", size: 10, kind: "projectFiles", added: false, copied: true }, { r: "data", p: "notes.json", size: 10, kind: "core", added: true, copied: false }, { r: "uncommitted", p: "src/half-written.js", repository: "/home/owner/projects/app", size: 10, kind: "code", added: false, deleted: false, copied: true }],
  repositories: [{ root: "/home/owner/projects/app", refs: ["refs/heads/main"] }] } };
const taken = { status: "taken", at, copyAt: at, failed: [], reason: "", held: [{ kind: "comment", title: "x Thanks for the question, here is how it works", at }, { kind: "reminder", title: "Call the bank", at }, { kind: "workflow", title: "Nightly review", at: null }] };
const paired = { id: "d1", name: "Desktop", role: "takeover", alertHours: 24, paused: false, pairedAt: at, lastRunAt: at, lastGoodAt: at, last: { status: "complete", bytes: 3_400_000_000, failed: 0, failedItems: [] }, progress: null, queued: false, stale: false };

const states = {
  offer: { ...base, offers: [offer] },
  standby: { ...base, offers: [{ ...offer, active: "Desktop", standby: true }], standby },
  taken: { ...base, takeover: taken },
  opened: { ...base, standby: { ...standby, open: true } },
  failed: { ...base, offers: [offer], takeover: { status: "failed", at, reason: "ENOSPC: no space left on device, write", held: [], failed: [] } },
  allow: { ...base, destinations: [paired, { ...paired, id: "d2", name: "Old server", groupNeeds: "update" }] },
  auto: { ...base, group: "group-1", destinations: [paired], auto: { on: false, frozen: false, reason: null, voters: 3 } },
  two: { ...base, group: "group-1", destinations: [paired], auto: { on: false, frozen: false, reason: "voters", voters: 2 } },
  frozen: { ...base, group: "group-1", destinations: [paired], auto: { on: true, frozen: true, reason: null, voters: 3 } },
  elected: { ...base, takeover: { ...taken, automatic: true } },
  superseded: { ...base, takeover: { ...taken, status: "superseded" } },
};
const AUTOMATIC = new Set(["auto", "two", "frozen"]);

for (const width of [1280]) {
  for (const [name, status] of Object.entries(states).filter((_, index) => [0, 2].includes(index))) {
    test(`${name} at ${width}`, async ({ browser }, info) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width, height: 1400 }, hasTouch: width < 760 });
      await noyau.login(context);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const asked = [], sent = [];
      await page.route("**/api/peers", (route) => route.fulfill({ json: status }));
      await page.route("**/api/peers/auto", (route) => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: { ...status, auto: { ...status.auto, on: !status.auto.on, frozen: false }, unreached: status.auto.on ? ["Attic"] : [] } }); });
      await page.route("**/api/peers/takeover/group-1", (route) => { asked.push(route.request().method()); if (route.request().method() === "POST") sent.push(route.request().postDataJSON());
        return route.fulfill({ json: route.request().method() === "GET" ? survey : { unavailable: [], restarting: false } }); });
      await page.goto(`${noyau.url}/?view=admin&section=stockage&lang=en`);
      const section = page.locator("#reglages-stockage");
      const audit = async () => expect(await auditUi(page, { scope: "#reglages-stockage", touchMin: width < 760 ? 40 : 32 })).toEqual([]);
      const shot = async (label) => {
        await section.getByText("Take over", { exact: true }).first().scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath(`${label}-${width}.png`) });
      };
      await expect(section.getByText(AUTOMATIC.has(name) ? "If this computer is down" : "If the active machine is down")).toBeVisible({ timeout: 60_000 });
      if (AUTOMATIC.has(name)) await expect(section.getByRole("switch", { name: "Automatic takeover" })).toBeVisible();
      await audit();
      const closed = section.locator("details.ny-backup-list:not([open]) > summary");
      while (await closed.count()) await closed.first().click();
      await audit();
      await shot(name);
      if (name === "offer") {
        await section.getByRole("button", { name: "Take over here" }).click();
        await expect(section.getByText("Laptop in the office does not answer")).toBeVisible();
        const confirm = section.getByRole("button", { name: "Take over", exact: true });
        await expect(confirm).toBeDisabled();
        await audit();
        await shot("confirm");
        await section.getByRole("switch", { name: /newer, incomplete copy/ }).click();
        await section.getByRole("switch", { name: /I understand/ }).click();
        await confirm.click();
        await expect(section.getByText("Restart Noyau to finish", { exact: true })).toBeVisible();
        expect(asked).toEqual(["GET", "POST"]);
        expect(sent).toEqual([{ confirm: true, copy: "newer" }]);
        await audit();
      }
      if (name === "two") {
        await expect(section.getByRole("switch", { name: "Automatic takeover" })).toBeDisabled();
        await expect(section.getByText("Needs three computers or more.")).toBeVisible();
      }
      if (name === "auto" || name === "frozen") {
        const on = name === "frozen";
        await section.getByRole("switch", { name: "Automatic takeover" }).click();
        // What it costs is read before anything is sent.
        await expect(section.getByText(on ? "Turn automatic takeover off?" : "This computer stops after 30 seconds alone")).toBeVisible();
        if (!on) await expect(section.getByText("Keep most of your computers on")).toBeVisible();
        expect(sent).toEqual([]);
        await audit();
        await shot(`${name}-confirm`);
        await section.getByRole("button", { name: on ? "Turn off" : "Turn on" }).click();
        await expect(section.getByRole("switch", { name: "Automatic takeover" })).toHaveAttribute("aria-checked", String(!on));
        expect(sent).toEqual([{ on: !on, confirm: true }]);
        if (on) await expect(section.getByText("Not told yet: Attic")).toBeVisible();
        await audit();
      }
      expect(errors).toEqual([]);
      await context.close();
    });
  }
}
