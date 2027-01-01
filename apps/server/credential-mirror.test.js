// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CredentialMirror } from "./credential-mirror.js";
import { onTeardown, removeTempDir } from "./test-support/teardown.js";

const temp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-mirror-")); onTeardown(t, () => removeTempDir(dir)); return dir; };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("mirror validates JSON, preserves inode, observes rename and restricts permissions", async (t) => {
  const dir = temp(t); const source = path.join(dir, "auth.json");
  fs.writeFileSync(source, '{"token":"one"}');
  const mirror = new CredentialMirror(path.join(dir, "mirrors"), { interval: 25 }); onTeardown(t, () => mirror.close());
  const target = mirror.file(source); const inode = fs.statSync(target).ino;
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  assert.equal(fs.statSync(target).size, 4096);
  fs.writeFileSync(`${source}.new`, '{"token":"two"}'); fs.renameSync(`${source}.new`, source);
  for (let i = 0; i < 80 && JSON.parse(fs.readFileSync(target)).token !== "two"; i++) await wait(10);
  assert.equal(JSON.parse(fs.readFileSync(target)).token, "two");
  assert.equal(fs.statSync(target).ino, inode);
  fs.writeFileSync(source, "{"); mirror.refreshAll();
  assert.equal(JSON.parse(fs.readFileSync(target)).token, "two");
  fs.writeFileSync(source, JSON.stringify({ token: "x".repeat(5000) })); mirror.refreshAll();
  assert.equal(fs.statSync(target).size, 8192);
  assert.equal(fs.statSync(target).ino, inode);
  fs.writeFileSync(source, '{"token":"short"}'); mirror.refreshAll();
  assert.equal(fs.statSync(target).size, 8192);
  assert.equal(JSON.parse(fs.readFileSync(target)).token, "short");
  mirror.close();
  const restarted = new CredentialMirror(path.join(dir, "mirrors")); onTeardown(t, () => restarted.close());
  assert.equal(restarted.file(source), target);
  assert.equal(fs.statSync(target).ino, inode);
  assert.equal(JSON.parse(fs.readFileSync(target)).token, "short");
  fs.unlinkSync(source); restarted.refreshAll();
  assert.deepEqual(JSON.parse(fs.readFileSync(target)), {});
  fs.writeFileSync(source, '{"token":"short"}'); restarted.refreshAll();
  assert.equal(JSON.parse(fs.readFileSync(target)).token, "short");
  fs.writeFileSync(source, JSON.stringify({ token: "x".repeat(9000) }));
  assert.throws(() => restarted.assertFresh(source, "claude"), { code: "SHARED_CREDENTIAL_UNAVAILABLE" });
});

test("refuses a credential symlink instead of copying another host file", (t) => {
  const dir = temp(t); const source = path.join(dir, "auth.json"); const other = path.join(dir, "other.json");
  fs.writeFileSync(other, '{"token":"fake"}'); fs.symlinkSync(other, source);
  const mirror = new CredentialMirror(path.join(dir, "mirrors")); onTeardown(t, () => mirror.close());
  assert.throws(() => mirror.assertFresh(source, "codex"), { code: "SHARED_CREDENTIAL_UNAVAILABLE" });
});
