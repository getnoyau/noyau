// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { exitWithParent, isTestInstance, powerAllowed } from "./host-effects.js";

test("a test instance is NODE_ENV=test or a data folder under the temp folder", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-host-effects-"));
  try {
    const link = path.join(tmp, "link");
    await fs.mkdir(path.join(tmp, "real", "data"), { recursive: true });
    await fs.symlink(path.join(tmp, "real"), link);
    assert.equal(isTestInstance({ env: { NODE_ENV: "test" }, dataDir: "/srv/noyau/.data" }), true);
    assert.equal(isTestInstance({ env: { NODE_ENV: "production" }, dataDir: path.join(tmp, "data") }), true);
    // Reached through a symlink, or with the temp folder itself given through one: still under it.
    assert.equal(isTestInstance({ env: {}, dataDir: path.join(link, "data"), tmpdir: tmp }), true);
    assert.equal(isTestInstance({ env: {}, dataDir: path.join(tmp, "real", "data"), tmpdir: link }), true);
    // A data folder not created yet, under a temp folder reached through a symlink (macOS: /var/folders -> /private/var/folders).
    assert.equal(isTestInstance({ env: {}, dataDir: path.join(link, "not-yet", "data"), tmpdir: path.join(tmp, "real") }), true);
    assert.equal(isTestInstance({ env: {}, dataDir: path.join(tmp, "real", "not-yet", "data"), tmpdir: link }), true);
    assert.equal(isTestInstance({ env: {}, dataDir: path.join(tmp, "elsewhere", "data"), tmpdir: link }), false);
    assert.equal(isTestInstance({ env: { NODE_ENV: "production" }, dataDir: "/home/someone/noyau/.data" }), false);
    assert.equal(isTestInstance({ env: {}, dataDir: `${tmp}-sibling/data`, tmpdir: tmp }), false);
  } finally { await fs.rm(tmp, { recursive: true, force: true }); }
});

test("sleep mode runs on the live instance only, NOYAU_POWER forces it either way", () => {
  assert.equal(powerAllowed({ env: {}, testInstance: false }), true);
  assert.equal(powerAllowed({ env: {}, testInstance: true }), false);
  assert.equal(powerAllowed({ env: { NOYAU_POWER: "off" }, testInstance: false }), false);
  assert.equal(powerAllowed({ env: { NOYAU_POWER: "on" }, testInstance: true }), true);
});

test("exitWithParent exits once the parent pid changes, not before", async () => {
  let ppid = 4242;
  const exits = [];
  const stop = exitWithParent({ ppid: () => ppid, exit: (code) => exits.push(code), intervalMs: 5 });
  try {
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(exits, []);
    ppid = 1;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(exits[0], 0);
  } finally { stop(); }
});
