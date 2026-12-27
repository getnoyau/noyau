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

test("a destination inside the data folder is refused", async (t) => {
  const f = await setup(t);
  await assert.rejects(f.service.prepare({ destination: f.dataDir }), { code: "destination" });
  await assert.rejects(f.service.prepare({ destination: "relative/folder" }), { code: "destination" });
  await assert.rejects(f.service.prepare({ destination: path.join(f.base, "nowhere") }), { code: "destination-missing" });
});

test("what a restore set aside is listed with its size and deleted only on request", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-backup-aside-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const aside = path.join(dataDir, "backup", "before-restore-2026-12-27T10-00-00-000Z");
  await fs.mkdir(path.join(aside, "data"), { recursive: true });
  await fs.writeFile(path.join(aside, "data", "projects.json"), "12345");
  await fs.writeFile(path.join(dataDir, "backup", "key"), "kept");
  const service = new BackupService({ dataDir });
  assert.deepEqual((await service.status()).setAside.map(({ name, bytes }) => [name, bytes]), [[path.basename(aside), 5]]);
  for (const name of ["key", "..", "before-restore-../..", ""]) await assert.rejects(service.deleteSetAside(name), { code: "not-found" });
  assert.deepEqual((await service.deleteSetAside(path.basename(aside))).setAside, []);
  assert.equal(await fs.readFile(path.join(dataDir, "backup", "key"), "utf8"), "kept");
});
