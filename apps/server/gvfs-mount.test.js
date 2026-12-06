// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createGvfsMount } from "./gvfs-mount.js";

const hung = () => Object.assign(new Error("Command failed"), { killed: true, signal: "SIGKILL" });

test("a hung gio mount restarts gvfsd once, then mounts again", async () => {
  const calls = [];
  let mounts = 0;
  const exec = async (file, args) => { calls.push([file, ...args].join(" ")); if (args[0] === "mount" && mounts++ === 0) throw hung(); };
  await createGvfsMount({ exec, now: () => 1_000_000 })("smb://nas/share");
  assert.deepEqual(calls, ["/usr/bin/gio mount smb://nas/share", "/usr/bin/systemctl --user restart gvfs-daemon.service", "/usr/bin/gio mount smb://nas/share"]);
});

test("gvfsd is restarted at most every ten minutes and fast failures never restart it", async () => {
  let restarts = 0, clock = 1_000_000;
  const exec = async (file, args) => { if (file.endsWith("systemctl")) { restarts++; return; } throw args[1] === "smb://down" ? hung() : Object.assign(new Error("bad password"), { code: 2 }); };
  const mount = createGvfsMount({ exec, now: () => clock });
  await assert.rejects(mount("smb://down"));
  await assert.rejects(mount("smb://down"));
  await assert.rejects(mount("smb://auth"));
  assert.equal(restarts, 1);
  clock += 10 * 60_000;
  await assert.rejects(mount("smb://down"));
  assert.equal(restarts, 2);
});

test("an already mounted share counts as mounted", async () => {
  const exec = async () => { throw Object.assign(new Error("x"), { stderr: "already mounted" }); };
  await createGvfsMount({ exec })("smb://nas/share");
});
