// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseDockerDf, parseDu, readDisk, StorageUsage, unmountedPartitions } from "./storage-usage.js";

test("reads du output sorted, including paths with spaces", () => {
  assert.deepEqual(parseDu("10\t/a\n300\t/a/b c\ndu: impossible\n"), [{ path: "/a/b c", kb: 300 }, { path: "/a", kb: 10 }]);
});

test("reads docker usage and skips broken lines", () => {
  assert.deepEqual(parseDockerDf('{"Type":"Images","Size":"21GB","Reclaimable":"7GB (33%)"}\nnope\n'), [{ type: "Images", size: "21GB", reclaimable: "7GB (33%)" }]);
});

test("lists only unmounted partitions", () => {
  const json = JSON.stringify({ blockdevices: [{ name: "nvme0n1", type: "disk", children: [{ name: "p2", type: "part", size: "700G", mountpoint: null, fstype: "ntfs" }, { name: "p4", type: "part", size: "252G", mountpoint: "/" }] }] });
  assert.deepEqual(unmountedPartitions(json), [{ name: "p2", size: "700G", fstype: "ntfs", label: null }]);
  assert.deepEqual(unmountedPartitions("cassé"), []);
});

test("reports the disk like df", async () => {
  const disk = await readDisk("/");
  assert.ok(disk.totalKb >= disk.usedKb && disk.percent >= 0 && disk.percent <= 100);
});

test("keeps du output when some folders are unreadable, answers at once, and only rescans when asked or stale", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "storage-usage-"));
  let scans = 0;
  let clock = 1_000_000;
  const exec = async (command) => {
    if (command !== "ionice") return { stdout: "" };
    scans += 1;
    throw Object.assign(new Error("exit 1"), { stdout: "500\t/\n" });
  };
  // Fixed scan command: macOS uses plain du, Linux ionice.
  const scanCommand = ["ionice", ["-c3", "du"]];
  const usage = new StorageUsage({ file: path.join(dir, "s.json"), exec, now: () => clock, scanCommand });
  const first = await usage.view();
  assert.equal(first.scanning, true);
  await usage.scanning;
  const second = await usage.view();
  assert.equal(second.scanning, false);
  assert.deepEqual(second.folders, [{ path: "/", kb: 500 }]);
  assert.equal(scans, 1);
  await usage.view({ refresh: true });
  await usage.scanning;
  assert.equal(scans, 2);
  clock += 7 * 3_600_000;
  await usage.view();
  await usage.scanning;
  assert.equal(scans, 3);
  const reloaded = new StorageUsage({ file: path.join(dir, "s.json"), exec, now: () => clock, scanCommand });
  await reloaded.load();
  assert.deepEqual(reloaded.result.folders, [{ path: "/", kb: 500 }]);
  await fs.rm(dir, { recursive: true });
});

test("reports a failed scan instead of hanging", async () => {
  const usage = new StorageUsage({ file: "/nonexistent/x/s.json", exec: async () => { throw Object.assign(new Error("timeout"), { killed: true }); } });
  await usage.view();
  await usage.scanning;
  assert.equal((await usage.view({})).scanning, true);
  await usage.scanning;
  assert.equal(usage.error, "timeout");
});
