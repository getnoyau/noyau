// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CredentialMirror, credentialExpiry } from "./credential-mirror.js";
import { bwrapAvailable, memberCredentials, sandboxCommand } from "./sandbox.js";
import { onTeardown, removeTempDir, stopChild } from "./test-support/teardown.js";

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

test("live sandbox sees a rotated mirror, cannot write and reads valid JSON during updates", { skip: process.platform !== "linux" || !bwrapAvailable(), timeout: 120000 }, async (t) => {
  const dir = temp(t); const owner = path.join(dir, "owner"); const root = path.join(dir, "noyau");
  const dataDir = path.join(root, ".data"); const home = path.join(dataDir, "home"); const work = path.join(dir, "work");
  for (const p of [path.join(owner, ".claude"), dataDir, home, work]) fs.mkdirSync(p, { recursive: true });
  const source = path.join(owner, ".claude", ".credentials.json"); fs.writeFileSync(source, '{"token":"old"}');
  let mirror = new CredentialMirror(path.join(dataDir, "mirrors"), { interval: 25 }); onTeardown(t, () => mirror.close());
  const script = `const fs=require('fs'); const p=process.env.HOME+'/.claude/.credentials.json'; console.log(JSON.parse(fs.readFileSync(p)).token); process.stdin.once('data',()=>{let errors=0; for(let i=0;i<10000;i++){try{JSON.parse(fs.readFileSync(p))}catch{errors++}} let writable=true;try{fs.writeFileSync(p,'bad')}catch{writable=false} console.log(JSON.stringify({token:JSON.parse(fs.readFileSync(p)).token,errors,writable}));});`;
  const options = { ...memberCredentials({ hostHome: owner, share: true, overlayRoot: path.join(dataDir, "accounts"), accountRoots: [] }), cwd: work, home, hostHome: owner, root, dataDir, credentialMirror: mirror, credentialEngine: "claude" };
  const args = sandboxCommand([process.execPath, "-e", script], options);
  const child = spawn(args[0], args.slice(1), { stdio: ["pipe", "pipe", "pipe"] }); onTeardown(t, () => stopChild(child));
  const exited = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); });
  let out = ""; let err = ""; child.stdout.on("data", (v) => { out += v; }); child.stderr.on("data", (v) => { err += v; });
  for (let i = 0; i < 200 && !out.includes("\n"); i++) await wait(10);
  assert.equal(out.trim(), "old", err);
  const target = mirror.file(source, "claude");
  mirror.close(); mirror = new CredentialMirror(path.join(dataDir, "mirrors"), { interval: 25 });
  fs.writeFileSync(`${source}.new`, '{"token":"new"}'); fs.renameSync(`${source}.new`, source);
  for (let i = 0; i < 100 && JSON.parse(fs.readFileSync(target)).token !== "new"; i++) await wait(10);
  assert.equal(JSON.parse(fs.readFileSync(target)).token, "new");
  child.stdin.write("start\n");
  for (let i = 0; i < 10000; i++) { fs.writeFileSync(source, JSON.stringify({ token: "new", n: i })); mirror.refreshAll(); if (i % 50 === 0) await new Promise((resolve) => setImmediate(resolve)); }
  child.stdin.end();
  const code = await exited;
  assert.equal(code, 0, err);
  assert.deepEqual(JSON.parse(out.trim().split("\n")[1]), { token: "new", errors: 0, writable: false });
});

test("expiry guard warns once per expiration, persists deduplication and allows renewed credentials", (t) => {
  const dir = temp(t); const source = path.join(dir, "auth.json"); const root = path.join(dir, "mirrors");
  const now = 1_800_000_000_000; const alerts = [];
  fs.writeFileSync(source, JSON.stringify({ claudeAiOauth: { expiresAt: now + 9 * 60_000 } }));
  const options = { now: () => now, onExpiring: (engine, expiry) => alerts.push([engine, expiry]) };
  const mirror = new CredentialMirror(root, options);
  assert.throws(() => mirror.assertFresh(source, "claude"), { code: "SHARED_CREDENTIAL_EXPIRED" });
  mirror.refreshAll(); assert.equal(alerts.length, 1); mirror.close();
  const restarted = new CredentialMirror(root, options); onTeardown(t, () => restarted.close());
  assert.throws(() => restarted.assertFresh(source, "claude"), { code: "SHARED_CREDENTIAL_EXPIRED" });
  assert.equal(alerts.length, 1);
  fs.writeFileSync(source, JSON.stringify({ claudeAiOauth: { expiresAt: now + 60 * 60_000 } }));
  assert.doesNotThrow(() => restarted.assertFresh(source, "claude"));
  fs.writeFileSync(source, JSON.stringify({ claudeAiOauth: { expiresAt: now - 1 } }));
  assert.throws(() => restarted.assertFresh(source, "claude"), { code: "SHARED_CREDENTIAL_EXPIRED" });
  assert.equal(alerts.length, 2);
});

test("launch rejects an expiring selected shared credential before constructing the sandbox", (t) => {
  const dir = temp(t); const owner = path.join(dir, "owner"); const root = path.join(dir, "noyau");
  const dataDir = path.join(root, ".data"); const home = path.join(dataDir, "home"); const work = path.join(dir, "work");
  for (const p of [path.join(owner, ".claude"), dataDir, home, work]) fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(owner, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { expiresAt: Date.now() + 60_000 } }));
  const mirror = new CredentialMirror(path.join(dataDir, "mirrors")); onTeardown(t, () => mirror.close());
  const options = { ...memberCredentials({ hostHome: owner, share: true, engine: "claude", overlayRoot: path.join(dataDir, "accounts"), accountRoots: [] }), cwd: work, home, hostHome: owner, root, dataDir, credentialMirror: mirror, credentialEngine: "claude" };
  assert.throws(() => sandboxCommand(["claude"], options), { code: "SHARED_CREDENTIAL_EXPIRED" });
});


test("known expiry formats include Claude, OAuth timestamps and Codex JWTs", () => {
  const exp = 1_800_000_000;
  const jwt = `e30.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.signature`;
  assert.equal(credentialExpiry({ claudeAiOauth: { expiresAt: exp * 1000 } }), exp * 1000);
  assert.equal(credentialExpiry({ expires_at: exp }), exp * 1000);
  assert.equal(credentialExpiry({ expires_at: 0 }), 0);
  assert.equal(credentialExpiry({ tokens: { access_token: jwt } }), exp * 1000);
  assert.equal(credentialExpiry({ tokens: { access_token: "opaque" } }), null);
});

test("separate agent user retains the original read-only bind without opening the protected mirror", (t) => {
  const dir = temp(t); const owner = path.join(dir, "owner"); const root = path.join(dir, "noyau"); const dataDir = path.join(root, ".data"); const home = path.join(dataDir, "home"); const work = path.join(dir, "work");
  for (const p of [path.join(owner, ".claude"), dataDir, home, work]) fs.mkdirSync(p, { recursive: true });
  const source = path.join(owner, ".claude", ".credentials.json"); fs.writeFileSync(source, '{"token":"fake"}');
  const mirror = new CredentialMirror(path.join(dataDir, "mirrors")); onTeardown(t, () => mirror.close());
  const options = { ...memberCredentials({ hostHome: owner, share: true, engine: "claude", overlayRoot: path.join(dataDir, "accounts"), accountRoots: [] }), cwd: work, home, hostHome: owner, root, dataDir, credentialMirror: mirror, credentialEngine: "claude", mountCredentialMirror: false };
  const args = sandboxCommand(["claude"], options);
  assert.ok(args.some((value, i) => value === "--ro-bind" && args[i + 1] === source && args[i + 2] === source));
  assert.ok(!args.includes(mirror.file(source)));
});

test("refuses a credential symlink instead of copying another host file", (t) => {
  const dir = temp(t); const source = path.join(dir, "auth.json"); const other = path.join(dir, "other.json");
  fs.writeFileSync(other, '{"token":"fake"}'); fs.symlinkSync(other, source);
  const mirror = new CredentialMirror(path.join(dir, "mirrors")); onTeardown(t, () => mirror.close());
  assert.throws(() => mirror.assertFresh(source, "codex"), { code: "SHARED_CREDENTIAL_UNAVAILABLE" });
});

test("disabled subscription sharing stops propagating renewed credentials", (t) => {
  const dir = temp(t); const source = path.join(dir, "auth.json"); let enabled = true;
  fs.writeFileSync(source, '{"token":"one"}');
  const mirror = new CredentialMirror(path.join(dir, "mirrors"), { enabled: () => enabled }); onTeardown(t, () => mirror.close());
  const target = mirror.file(source, "codex");
  enabled = false; fs.writeFileSync(source, '{"token":"two"}'); mirror.refreshAll();
  assert.throws(() => mirror.assertFresh(source, "codex"), { code: "SHARED_CREDENTIAL_DISABLED" });
  assert.equal(JSON.parse(fs.readFileSync(target)).token, "one");
  enabled = true; mirror.refreshAll();
  assert.equal(JSON.parse(fs.readFileSync(target)).token, "two");
});

test("a failed notification is retried and marked only after delivery", async (t) => {
  const dir = temp(t); const source = path.join(dir, "auth.json"); let calls = 0;
  fs.writeFileSync(source, JSON.stringify({ expiresAt: Date.now() + 60_000 }));
  const mirror = new CredentialMirror(path.join(dir, "mirrors"), { onExpiring: () => { calls++; return calls === 1 ? Promise.reject(new Error("unavailable")) : Promise.resolve(); } }); onTeardown(t, () => mirror.close());
  assert.throws(() => mirror.assertFresh(source, "codex"), { code: "SHARED_CREDENTIAL_EXPIRED" });
  await new Promise((resolve) => setImmediate(resolve)); mirror.refreshAll();
  await new Promise((resolve) => setImmediate(resolve)); mirror.refreshAll();
  assert.equal(calls, 2);
});
