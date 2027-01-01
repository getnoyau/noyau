// SPDX-License-Identifier: AGPL-3.0-only
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { applyRelease, backupData, verifyTag } from "./release-update.js";

const exec = promisify(execFile);
const created = [];
const tmp = async () => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-release-")); created.push(dir); return dir; };
after(() => Promise.all(created.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const GIT_ENV = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
const git = async (cwd, ...args) => (await exec("git", args, { cwd, env: { ...process.env, ...GIT_ENV } })).stdout.trim();
// Real git calls go through; npm and the restart are simulated.
const fakeRun = ({ failOn = null, calls = [] } = {}) => async (command, args, options = {}) => {
  calls.push([command, ...args].join(" "));
  if (command === "git") { await exec(command, args, { env: { ...process.env, ...GIT_ENV, ...(options.env || {}) } }); return; }
  if (failOn && [command, ...args].join(" ").includes(failOn)) throw new Error(`${command} a échoué (code 1)`);
  if (command === "npm" && args.includes("build")) await fs.writeFile(path.join(args[args.indexOf("--prefix") + 1], "built.txt"), "ok");
};
const read = async (command, args, { env } = {}) => (await exec(command, args, { env: { ...process.env, ...GIT_ENV, ...(env || {}) } })).stdout.trim();
const implementation = (installed = true) => ({ service: { status: async () => ({ installed }), restartCommand: () => ["fake-restart", ["noyau"]] } });

// Throwaway release keys: tags of the fixtures are signed like real releases.
const throwawayKey = async (dir, name) => {
  const key = path.join(dir, name);
  await exec("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key]);
  return { key, signer: `noyau-release namespaces="git" ${(await fs.readFile(`${key}.pub`, "utf8")).trim()}\n` };
};
let releaseKey = null;
const sharedKey = async () => (releaseKey ||= throwawayKey(await tmp(), "release"));

/** "Official" (bare) repository with v1.0.0 (which ships release-keys/allowed_signers) and an installation cloned at v1.0.0. */
async function fixture({ signKey = null, trusted = true } = {}) {
  const root = await tmp();
  const work = path.join(root, "work");
  const origin = path.join(root, "origin.git");
  await fs.mkdir(work);
  await git(work, "init", "-q", "-b", "main");
  const { key, signer } = await sharedKey();
  await git(work, "config", "gpg.format", "ssh");
  await git(work, "config", "user.signingkey", signKey || key);
  if (trusted) { await fs.mkdir(path.join(work, "release-keys")); await fs.writeFile(path.join(work, "release-keys", "allowed_signers"), signer); }
  const release = async (version, { sign = true } = {}) => {
    await fs.writeFile(path.join(work, "package.json"), JSON.stringify({ name: "noyau", version }));
    await fs.writeFile(path.join(work, "app.js"), `export const v = "${version}";\n`);
    await git(work, "add", "-A");
    await git(work, "commit", "-q", "-m", `v${version}`);
    await git(work, "tag", ...(sign ? ["-s"] : ["-a"]), "-m", `v${version}`, `v${version}`);
    return git(work, "rev-parse", `v${version}^{commit}`);
  };
  await release("1.0.0");
  await git(root, "clone", "-q", "--bare", work, origin);
  const app = path.join(root, "app");
  await git(root, "clone", "-q", "--depth", "1", "--branch", "v1.0.0", `file://${origin}`, app);
  await fs.writeFile(path.join(app, ".git", "info", "exclude"), "built.txt\n");
  const data = path.join(root, "data");
  await fs.mkdir(path.join(data, "project-files"), { recursive: true });
  await fs.writeFile(path.join(data, "profiles.json"), "{}");
  await fs.writeFile(path.join(data, "project-files", "gros.bin"), "x");
  const publish = async (version, options) => { const sha = await release(version, options); await git(work, "push", "-q", origin, "main", "--tags"); return sha; };
  return { root, work, origin, app, data, publish };
}

const healthOf = (app) => async () => JSON.parse(await fs.readFile(path.join(app, "package.json"), "utf8"));

test("applyRelease: signed tag verified, backup, build alongside then switch", async () => {
  const { app, data, publish } = await fixture();
  const commit = await publish("1.1.0");
  const calls = [];
  const steps = [];
  const result = await applyRelease({ appDir: app, dataDir: data, tag: "v1.1.0", expectedCommit: commit, currentVersion: "1.0.0", implementation: implementation(), run: fakeRun({ calls }), read, health: healthOf(app), healthIntervalMs: 10, log: () => {}, progress: (id, state) => steps.push(`${id}:${state}`), freeBytes: Infinity });
  assert.equal(result.to, "1.1.0");
  assert.equal(result.verified, "signature");
  assert.equal(await git(app, "rev-parse", "HEAD"), commit);
  assert.equal(await fs.readFile(path.join(app, "built.txt"), "utf8"), "ok");
  assert.equal(JSON.parse(await fs.readFile(`${app}.previous/package.json`, "utf8")).version, "1.0.0");
  assert.ok(calls.includes("fake-restart noyau"));
  assert.ok(calls.some((call) => call.startsWith(`git -C ${app} fetch`) && call.includes("--tags")));
  assert.ok(!calls.some((call) => call.includes("pull")), "jamais de pull de branche");
  // Backup: the data, without the uploaded files.
  assert.equal(await fs.readFile(path.join(result.backup.dir, "profiles.json"), "utf8"), "{}");
  await assert.rejects(fs.access(path.join(result.backup.dir, "project-files")));
  assert.ok(steps.includes("health:done"));
});

test("applyRelease: commit different from the one announced by GitHub, refused without touching anything", async () => {
  const { app, data, publish } = await fixture();
  await publish("1.1.0");
  await assert.rejects(
    applyRelease({ appDir: app, dataDir: data, tag: "v1.1.0", expectedCommit: "0".repeat(40), currentVersion: "1.0.0", implementation: implementation(), run: fakeRun(), read, log: () => {}, freeBytes: Infinity }),
    (error) => /GitHub reports/.test(error.message) && error.unchanged === true,
  );
  assert.equal(JSON.parse(await fs.readFile(path.join(app, "package.json"), "utf8")).version, "1.0.0");
  await assert.rejects(fs.access(`${app}.next`));
});

test("applyRelease: refuses a downgrade, an identical version and a modified tree", async () => {
  const { app, data, publish } = await fixture();
  const commit = await publish("1.1.0");
  const base = { appDir: app, dataDir: data, expectedCommit: commit, implementation: implementation(), run: fakeRun(), read, log: () => {}, freeBytes: Infinity };
  await assert.rejects(applyRelease({ ...base, tag: "v1.0.0", currentVersion: "1.0.0" }), /downgrade not allowed/);
  await assert.rejects(applyRelease({ ...base, tag: "v0.9.0", currentVersion: "1.0.0" }), /downgrade not allowed/);
  await fs.writeFile(path.join(app, "app.js"), "// retouche locale\n");
  await assert.rejects(applyRelease({ ...base, tag: "v1.1.0", currentVersion: "1.0.0" }), /modified manually/);
});

test("applyRelease: build failure, the application in place is untouched", async () => {
  const { app, data, publish } = await fixture();
  const commit = await publish("1.1.0");
  const calls = [];
  await assert.rejects(
    applyRelease({ appDir: app, dataDir: data, tag: "v1.1.0", expectedCommit: commit, currentVersion: "1.0.0", implementation: implementation(), run: fakeRun({ failOn: "run build", calls }), read, log: () => {}, freeBytes: Infinity }),
    (error) => error.step === "build" && error.unchanged === true,
  );
  assert.equal(JSON.parse(await fs.readFile(path.join(app, "package.json"), "utf8")).version, "1.0.0");
  await assert.rejects(fs.access(`${app}.next`));
  assert.ok(!calls.includes("fake-restart noyau"), "pas de redémarrage");
});

test("applyRelease: the new version does not respond, automatic rollback to the previous one", async () => {
  const { app, data, publish } = await fixture();
  const commit = await publish("1.1.0");
  const calls = [];
  const steps = [];
  await assert.rejects(
    applyRelease({ appDir: app, dataDir: data, tag: "v1.1.0", expectedCommit: commit, currentVersion: "1.0.0", implementation: implementation(), run: fakeRun({ calls }), read, health: async () => ({ version: "1.0.0" }), healthTimeoutMs: 60, healthIntervalMs: 10, log: () => {}, progress: (id, state) => steps.push(`${id}:${state}`), freeBytes: Infinity }),
    (error) => error.step === "health" && error.rolledBack === true,
  );
  assert.equal(JSON.parse(await fs.readFile(path.join(app, "package.json"), "utf8")).version, "1.0.0");
  assert.equal(JSON.parse(await fs.readFile(`${app}.failed/package.json`, "utf8")).version, "1.1.0");
  assert.equal(calls.filter((call) => call === "fake-restart noyau").length, 2, "relancé sur la nouvelle puis sur l'ancienne");
  assert.ok(steps.includes("rollback:done"));
});

test("verifyTag: without an installed trust key, refused even if GitHub announces the same commit", async () => {
  const { app } = await fixture({ trusted: false });
  const commit = await git(app, "rev-parse", "HEAD");
  await assert.rejects(verifyTag({ appDir: app, tag: "v1.0.0", commit, expectedCommit: commit, run: fakeRun(), read }), /no trusted key/);
});

test("verifyTag: unsigned tag or tag signed by another key refused, signed tag accepted", async (t) => {
  const keys = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-release-keys-"));
  t.after(() => fs.rm(keys, { recursive: true, force: true }));
  const other = await throwawayKey(keys, "other");
  const { app, data, publish, work } = await fixture();
  const unsigned = await publish("1.1.0", { sign: false });
  await git(app, "fetch", "-q", "--tags", "origin");
  // The commit matches GitHub, but the signature is missing: refused all the same.
  await assert.rejects(verifyTag({ appDir: app, tag: "v1.1.0", commit: unsigned, expectedCommit: unsigned, run: fakeRun(), read }), /not signed by Noyau's release key/);
  await assert.rejects(
    applyRelease({ appDir: app, dataDir: data, tag: "v1.1.0", expectedCommit: unsigned, currentVersion: "1.0.0", implementation: implementation(), run: fakeRun(), read, log: () => {}, freeBytes: Infinity }),
    (error) => /not signed/.test(error.message) && error.step === "verify" && error.unchanged === true,
  );
  await git(work, "config", "user.signingkey", other.key);
  const forged = await publish("1.2.0");
  await git(app, "fetch", "-q", "--tags", "origin");
  await assert.rejects(verifyTag({ appDir: app, tag: "v1.2.0", commit: forged, expectedCommit: forged, run: fakeRun(), read }), /signature is invalid/);
  await git(work, "config", "user.signingkey", (await sharedKey()).key);
  const signed = await publish("1.3.0");
  await git(app, "fetch", "-q", "--tags", "origin");
  assert.deepEqual(await verifyTag({ appDir: app, tag: "v1.3.0", commit: signed, expectedCommit: null, run: fakeRun(), read }), { method: "signature" });
});

test("backupData: ignores large files and keeps the last three backups", async () => {
  const data = await tmp();
  await fs.writeFile(path.join(data, "small.json"), "{}");
  await fs.writeFile(path.join(data, "big.bin"), Buffer.alloc(6 * 1024 * 1024));
  for (let index = 0; index < 4; index += 1) await backupData({ dataDir: data, version: "1.0.0", now: Date.UTC(2026, 0, 1 + index) });
  const kept = (await fs.readdir(path.join(data, "backups"))).sort();
  assert.equal(kept.length, 3);
  assert.ok(!kept.some((name) => name.includes("2026-01-01")));
  const last = path.join(data, "backups", kept.at(-1));
  assert.equal(await fs.readFile(path.join(last, "small.json"), "utf8"), "{}");
  await assert.rejects(fs.access(path.join(last, "big.bin")));
  await assert.rejects(fs.access(path.join(last, "backups")));
});
