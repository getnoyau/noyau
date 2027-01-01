// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BackupService } from "./service.js";

async function setup(t) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-backup-service-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const dataDir = path.join(base, "data"), disk = path.join(base, "disk"), home = path.join(base, "home");
  for (const dir of [dataDir, disk, home]) await fs.mkdir(dir);
  await fs.writeFile(path.join(dataDir, "projects.json"), "{}");
  const clock = { at: Date.parse("2026-12-27T10:00:00Z") };
  const alerts = [];
  const service = new BackupService({ dataDir, home, now: () => clock.at, notify: (entry) => alerts.push(entry) });
  return { base, dataDir, disk, service, clock, alerts };
}

async function enable(f) {
  const prepared = await f.service.prepare({ destination: f.disk });
  await f.service.activate({ confirmation: prepared.recoveryKey.split("-")[prepared.askGroup - 1] });
  return prepared;
}

test("backup turns on only once the asked group of the recovery key is typed back", async (t) => {
  const f = await setup(t);
  const prepared = await f.service.prepare({ destination: f.disk });
  assert.equal(prepared.sameDisk, true);
  await assert.rejects(f.service.activate({ confirmation: "ZZZZ" }), { code: "confirmation" });
  assert.equal((await f.service.status()).settings.enabled, false);
  await f.service.activate({ confirmation: prepared.recoveryKey.split("-")[prepared.askGroup - 1].toLowerCase() });
  const status = await f.service.run();
  assert.equal(status.last.status, "complete");
  assert.equal(status.available, true);
  const [snapshot] = await f.service.snapshots({ destination: f.disk, recoveryKey: prepared.recoveryKey });
  assert.equal(snapshot.status, "complete");
});

test("a missing disk fails without creating anything, and an old backup raises one alert a day", async (t) => {
  const f = await setup(t);
  await enable(f);
  await f.service.tick();
  await fs.rename(f.disk, `${f.disk}-unplugged`);
  f.clock.at += 49 * 3_600_000;
  await f.service.tick();
  await f.service.tick();
  const status = await f.service.status();
  assert.equal(status.lastError.code, "destination-missing");
  assert.equal(status.stale, true);
  assert.equal(f.alerts.length, 1);
  await assert.rejects(fs.stat(f.disk), { code: "ENOENT" });
});
