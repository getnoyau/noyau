// SPDX-License-Identifier: AGPL-3.0-only
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { applyRelease, backupData, installKind, verifyTag, childEnv } from "./release-update.js";
import { update } from "./cli-maintenance.js";
import { runUpdateJob } from "./update-runner.mjs";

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

test("applyRelease: npm ci cut by the network is retried, then abandoned after three attempts", async () => {
  const { app, data, publish } = await fixture();
  const commit = await publish("1.1.0");
  let failures = 2;
  const flaky = fakeRun();
  const run = async (command, args, options) => {
    if (command === "npm" && args.includes("ci") && failures-- > 0) throw new Error("npm error code ECONNRESET");
    return flaky(command, args, options);
  };
  const result = await applyRelease({ appDir: app, dataDir: data, tag: "v1.1.0", expectedCommit: commit, currentVersion: "1.0.0", implementation: implementation(), run, read, health: healthOf(app), healthIntervalMs: 10, log: () => {}, freeBytes: Infinity, npmRetryDelayMs: 1 });
  assert.equal(result.to, "1.1.0");

  const next = await publish("1.2.0");
  await assert.rejects(
    applyRelease({ appDir: app, dataDir: data, tag: "v1.2.0", expectedCommit: next, currentVersion: "1.1.0", implementation: implementation(), run: fakeRun({ failOn: " ci " }), read, log: () => {}, freeBytes: Infinity, npmRetryDelayMs: 1 }),
    (error) => error.step === "deps" && error.unchanged === true,
  );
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

test("verifyTag: without an installed trust key, refused even if GitHub announces the same commit", async () => {
  const { app } = await fixture({ trusted: false });
  const commit = await git(app, "rev-parse", "HEAD");
  await assert.rejects(verifyTag({ appDir: app, tag: "v1.0.0", commit, expectedCommit: commit, run: fakeRun(), read }), /no trusted key/);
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

test("backupData: a file that disappears while Noyau runs does not stop the update, and large files are named", async (t) => {
  const data = await tmp();
  await fs.mkdir(path.join(data, "llm"));
  await fs.writeFile(path.join(data, "llm", "settings.json"), "{}");
  await fs.writeFile(path.join(data, "store.json"), "{}");
  await fs.writeFile(path.join(data, "store.json.1.tmp"), "{}");
  await fs.writeFile(path.join(data, "big.bin"), Buffer.alloc(6 * 1024 * 1024));
  // The server renames its temporary file between the listing and the copy.
  const { stat } = fs;
  t.mock.method(fs, "stat", async (file, ...rest) => { if (String(file).endsWith(".tmp")) await fs.rm(file, { force: true }); return stat(file, ...rest); });
  const backup = await backupData({ dataDir: data, version: "1.0.0" });
  assert.deepEqual((await fs.readdir(backup.dir)).sort(), ["store.json"]);
  assert.deepEqual(backup.large, ["big.bin"]);
});

test("installKind: Docker, npx, clone of another repository and data inside the application", async () => {
  const repo = "acme/noyau";
  const app = await tmp();
  assert.equal((await installKind({ appDir: app, env: { NOYAU_CONTAINER: "1" }, repo })).command, "docker compose pull && docker compose up -d");
  assert.equal((await installKind({ appDir: "/home/x/.npm/_npx/abc/node_modules/noyau", env: {}, repo })).kind, "npx");
  assert.equal((await installKind({ appDir: app, env: {}, repo })).kind, "package");
  await fs.mkdir(path.join(app, ".git"));
  const other = await installKind({ appDir: app, env: {}, repo, read: async () => "git@github.com:someone/fork.git" });
  assert.equal(other.inPlace, false);
  assert.equal(other.kind, "git-other");
  const official = await installKind({ appDir: app, env: {}, repo, read: async () => "git@github.com:acme/noyau.git" });
  assert.equal(official.inPlace, true);
  const inside = await installKind({ appDir: app, dataDir: path.join(app, ".data"), env: {}, repo, read: async () => "https://github.com/acme/noyau" });
  assert.equal(inside.inPlace, false);
});

test("update (CLI): without a published release, refuses and suggests --main", async () => {
  const app = await tmp();
  await fs.mkdir(path.join(app, ".git"));
  await fs.writeFile(path.join(app, "package.json"), JSON.stringify({ version: "1.0.0" }));
  const fetchImpl = async () => new Response("{}", { status: 404 });
  await assert.rejects(
    update({ appDir: app, implementation: implementation(), env: { NOYAU_UPDATE_REPO: "acme/noyau" }, read: async () => "https://github.com/acme/noyau.git", fetchImpl, log: () => {} }),
    /No releases have been published.*--main/,
  );
});

test("runUpdateJob: live status and audit, success then failure", async () => {
  const data = await tmp();
  const release = { version: "1.1.0", tag: "v1.1.0", commit: "c".repeat(40) };
  const job = { appDir: "/app", dataDir: data, port: 4242, actorId: "admin-1", from: "1.0.0", release };
  const ok = await runUpdateJob(job, { implementation: implementation(), updateImpl: async ({ progress }) => { progress("build", "done"); return { after: "1.1.0", backup: "/b" }; } });
  assert.equal(ok.state, "done");
  assert.equal(ok.steps.find((step) => step.id === "build").state, "done");
  assert.equal(JSON.parse(await fs.readFile(path.join(data, "update", "status.json"), "utf8")).state, "done");
  const failed = await runUpdateJob(job, { implementation: implementation(), updateImpl: async () => { throw Object.assign(new Error("Noyau 1.1.0 ne répond pas"), { step: "health", rolledBack: true }); } });
  assert.equal(failed.state, "rolled-back");
  const audit = (await fs.readFile(path.join(data, "admin-audit.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(audit.map((entry) => entry.action), ["update.done", "update.rollback"]);
  assert.equal(audit[1].details.rolledBack, true);
});

test("childEnv: the running node's folder goes first in PATH (nvm's npm outside an interactive shell)", () => {
  const env = childEnv({ A: "1" }, { PATH: "/usr/bin:/home/a/.nvm/versions/node/v22/bin" }, "/home/a/.nvm/versions/node/v22/bin/node");
  assert.equal(env.PATH, "/home/a/.nvm/versions/node/v22/bin:/usr/bin");
  assert.equal(env.A, "1");
  assert.equal(childEnv({}, {}, "/opt/node/bin/node").PATH, "/opt/node/bin");
});
