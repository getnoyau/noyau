// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TodoService } from "../apps/server/todo-service.js";

const scriptPath = fileURLToPath(new URL("../scripts/macos-smb-mount.sh", import.meta.url));
const run = (...args) => spawnSync("bash", [scriptPath, ...args], { encoding: "utf8" });

test("macOS mount: the script parses and asks for its three arguments", () => {
  assert.equal(spawnSync("bash", ["-n", scriptPath]).status, 0);
  assert.equal(run("smb://alex@nas/tasks").status, 2);
});

test("macOS mount: an address with a password is refused and not repeated", () => {
  const refused = run("smb://alex:hunter2@nas/tasks", "/tmp/none/tasks", "/tmp/none/password");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /without a password/);
  assert.doesNotMatch(refused.stdout + refused.stderr, /hunter2/);
});

test("macOS mount: only a user, a host and one share make an address", () => {
  for (const uri of ["smb://nas/tasks", "smb://alex@nas", "smb://alex@nas/tasks/deep", "https://alex@nas/tasks", ""])
    assert.match(run(uri, "/tmp/none/tasks", "/tmp/none/password").stderr, /invalid address/, uri);
  assert.match(run("smb://alex@nas:4450/tasks", "relative", "/tmp/none/password").stderr, /absolute path/);
});

test("macOS mount: the closed mount point of an absent share is an unreachable list, never an empty one", { skip: process.getuid?.() === 0 }, async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-mount-point-"));
  const mountPoint = path.join(tmpDir, "tasks");
  fs.mkdirSync(mountPoint, { mode: 0o000 });
  t.after(() => { fs.chmodSync(mountPoint, 0o700); fs.rmSync(tmpDir, { recursive: true, force: true }); });
  const service = new TodoService({ file: path.join(mountPoint, "TO DO.md") });
  await assert.rejects(service.list(), { publicCode: "todo-unreachable" });
  await assert.rejects(service.syncProjectFolders([{ id: "atlas", name: "Atlas" }]), { publicCode: "todo-unreachable" });
  fs.chmodSync(mountPoint, 0o700);
  assert.deepEqual(fs.readdirSync(mountPoint), []);
});
