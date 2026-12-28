// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { versionProblems, targetedTests, needsBuild, acquireLock, commitCache, cachedVerdict, tmpBase, isEnvironmentFailure, sessionStartedAt } from "./stop-check.mjs";

const hook = path.join(path.dirname(fileURLToPath(import.meta.url)), "stop-check.mjs");

test("version: a branch carries a fragment and leaves the version alone; a release bumps both files", () => {
  const same = { baseVersion: "0.313.1", version: "0.313.1", lockVersions: ["0.313.1", "0.313.1"] };
  const fragment = (value) => [{ file: "changelog.d/x.json", text: JSON.stringify(value) }];
  assert.deepEqual(versionProblems({ ...same, fragments: fragment({ kind: "patch", en: "Faster." }) }), []);
  assert.match(versionProblems(same)[0], /no changelog fragment/);
  assert.match(versionProblems({ ...same, fragments: fragment({ kind: "huge", en: "Faster." }) })[0], /changelog\.d\/x\.json: kind must be/);
  assert.deepEqual(versionProblems({ baseVersion: "0.313.1", version: "0.314.0", lockVersions: ["0.314.0", "0.314.0"] }), []);
  assert.match(versionProblems({ baseVersion: "0.313.10", version: "0.313.9", lockVersions: ["0.313.9", "0.313.9"] })[0], /below origin\/main's 0\.313\.10/);
  assert.match(versionProblems({ baseVersion: "0.313.1", version: "0.313.2", lockVersions: ["0.313.2", "0.313.1"] })[0], /package-lock\.json says 0\.313\.2 \/ 0\.313\.1/);
});

test("targeted tests: changed tests, sibling tests, tests importing the file, changelog test on a bump; never e2e specs or journeys", () => {
  const present = new Set(["apps/server/a.test.js", "test/b.test.js", "test/changelog.test.js", "scripts/c.test.mjs", "test/imports-d.test.js"]);
  const exists = (file) => present.has(file);
  const mentioning = (file) => file === "apps/server/d.js" ? ["test/imports-d.test.js"] : [];
  const files = ["apps/server/a.js", "apps/server/b.js", "scripts/c.mjs", "apps/server/d.js", "e2e/x.spec.mjs", "test/journey/y.js", "README.md", "package.json", "test/gone.test.js"];
  assert.deepEqual(targetedTests(files, { exists, mentioning }), ["apps/server/a.test.js", "test/b.test.js", "scripts/c.test.mjs", "test/imports-d.test.js", "test/changelog.test.js"]);
  assert.deepEqual(targetedTests(["docs/x.md"], { exists, mentioning }), []);
});

test("build only when the web app or its shared package changed", () => {
  assert.equal(needsBuild(["apps/server/a.js", "docs/b.md"]), false);
  assert.equal(needsBuild(["apps/web/src/app.jsx"]), true);
  assert.equal(needsBuild(["packages/shared/i18n.js"]), true);
});

const scratch = (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-stop-check-unit-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
};

test("lock: one holder at a time, waiters give up after the wait, a dead holder's lock is taken over", (t) => {
  const file = path.join(scratch(t), "lock");
  const release = acquireLock(file, { waitMs: 0, pid: 101, alive: () => true });
  assert.equal(typeof release, "function");
  assert.equal(fs.readFileSync(file, "utf8"), "101");
  const started = Date.now();
  assert.equal(acquireLock(file, { waitMs: 120, pollMs: 20, pid: 102, alive: () => true }), null);
  assert.ok(Date.now() - started >= 100, "waited before giving up");
  const takeover = acquireLock(file, { waitMs: 0, pid: 103, alive: (pid) => pid !== 101 });
  assert.equal(fs.readFileSync(file, "utf8"), "103");
  release();
  assert.equal(fs.readFileSync(file, "utf8"), "103", "a former holder never removes someone else's lock");
  takeover();
  assert.equal(fs.existsSync(file), false);
});

test("cache: a passed commit passes at once, a failing one blocks again until the third block, then lets go", (t) => {
  const cache = commitCache(scratch(t));
  assert.equal(cache.get("a..b"), null);
  assert.equal(cachedVerdict(null), null);
  cache.set("a..b", { ok: true, problems: [], blocks: 0 });
  assert.deepEqual(cachedVerdict(cache.get("a..b")), { exit: 0 });
  assert.deepEqual(cachedVerdict({ ok: false, problems: ["x"], blocks: 1 }), { exit: 2, block: true });
  assert.deepEqual(cachedVerdict({ ok: false, problems: ["x"], blocks: 2 }), { exit: 2, block: true });
  assert.deepEqual(cachedVerdict({ ok: false, problems: ["x"], blocks: 3 }), { exit: 0, warning: true });
});

function repo(t) {
  const root = scratch(t);
  const state = scratch(t);
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
  const version = (value) => { write("package.json", JSON.stringify({ version: value })); write("package-lock.json", JSON.stringify({ version: value, packages: { "": { version: value } } })); };
  const git = (...args) => execFileSync("git", ["-c", "user.email=t@example.test", "-c", "user.name=t", ...args], { cwd: root, stdio: "pipe" });
  const commit = (message) => { git("add", "."); git("commit", "-qm", message); };
  version("1.0.0");
  write("apps/site/changelog.mjs", "export const CHANGELOG = [];\n");
  write("lib/sum.js", "export const sum = (a, b) => a + b;\n");
  write("lib/sum.test.js", 'import test from "node:test"; import assert from "node:assert"; import { sum } from "./sum.js";\ntest("sum", () => assert.equal(sum(1, 2), 3));\n');
  git("init", "-q"); commit("init"); git("update-ref", "refs/remotes/origin/main", "HEAD");
  const env = { ...process.env, NOYAU_STOP_CHECK: "", NOYAU_STOP_CACHE_DIR: path.join(state, "cache"), NOYAU_STOP_LOCK_FILE: path.join(state, "lock") };
  // Through a linked folder, as in a macOS temp folder: the hook must not end without checking.
  fs.symlinkSync(path.dirname(hook), path.join(state, "linked"));
  const stop = (extra = {}) => spawnSync(process.execPath, [path.join(state, "linked", path.basename(hook))], { cwd: root, input: JSON.stringify({ cwd: root }), encoding: "utf8", env: { ...env, ...extra } });
  return { write, commit, stop, state, git, root, env };
}

test("hook: uncommitted changes never block; a new failing commit blocks three times, then lets go; a fixed commit passes", (t) => {
  const { write, commit, stop } = repo(t);
  assert.equal(stop().status, 0);
  write("lib/sum.js", "export const sum = (a, b) => a - b;\n");
  assert.equal(stop().status, 0, "uncommitted only");
  commit("break sum");
  let result = stop();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no changelog fragment/);
  assert.match(result.stderr, /Unit tests fail \(node --test lib\/sum\.test\.js\): sum/);
  assert.match(result.stderr, /block 1\/3/);
  assert.match(stop().stderr, /block 2\/3/);
  assert.equal(stop().status, 2);
  result = stop();
  assert.equal(result.status, 0, "the fourth stop on the same commit lets go");
  assert.match(result.stderr, /letting you stop/);
  assert.equal(stop().status, 0);
  write("changelog.d/fix.json", JSON.stringify({ kind: "patch", en: ["Sums are right again."] }));
  write("lib/sum.js", "export const sum = (a, b) => a + b;\n");
  commit("fix");
  result = stop();
  assert.equal(result.status, 0, result.stderr);
});

test("hook: while another check holds the lock, a missing fragment still blocks but tests are skipped with a warning", (t) => {
  const { write, commit, stop, state } = repo(t);
  fs.writeFileSync(path.join(state, "lock"), String(process.pid));
  write("lib/sum.js", "export const sum = (a, b) => a - b;\n");
  commit("break sum");
  const result = stop({ NOYAU_STOP_LOCK_WAIT_MS: "200" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /tests and build skipped/);
  assert.doesNotMatch(result.stderr, /Unit tests fail/);
  fs.rmSync(path.join(state, "lock"));
  assert.match(stop().stderr, /Unit tests fail/, "not cached: checked again once the lock is free");
});

test("macOS gets a short temporary folder: a tmux socket under its own passes the system's limit", () => {
  assert.equal(tmpBase("darwin"), "/tmp");
  assert.equal(tmpBase("linux"), os.tmpdir());
});

test("a failure of the machine is checked again instead of replayed from the cache, within the same three blocks", (t) => {
  assert.ok(isEnvironmentFailure({ output: "error connecting to /var/folders/x/sock (File name too long)" }));
  assert.ok(isEnvironmentFailure({ timedOut: true, output: "" }));
  assert.ok(!isEnvironmentFailure({ output: "not ok 1 - sum" }));
  assert.equal(cachedVerdict({ ok: false, problems: ["x"], blocks: 1, isEnvironment: true }), null);
  assert.deepEqual(cachedVerdict({ ok: false, problems: ["x"], blocks: 3, isEnvironment: true }), { exit: 0, warning: true });

  const { write, commit, stop, state } = repo(t);
  const marker = path.join(state, "full");
  fs.writeFileSync(marker, "");
  write("lib/sum.test.js", `import test from "node:test"; import fs from "node:fs";\ntest("disk", () => { if (fs.existsSync(${JSON.stringify(marker)})) throw new Error("ENOSPC: no space left on device"); });\n`);
  write("changelog.d/fix.json", JSON.stringify({ kind: "patch", en: ["Fine."] }));
  commit("check the disk");
  assert.match(stop().stderr, /block 1\/3/);
  fs.rmSync(marker);
  const again = stop();
  assert.equal(again.status, 0, again.stderr);
});

test("commits already on another main are not this branch's to judge", (t) => {
  const { write, commit, stop, git } = repo(t);
  // Someone else's work, ahead of origin/main but on the private main: it breaks the tests and has no fragment.
  write("lib/sum.js", "export const sum = (a, b) => a - b;\n");
  commit("someone else's");
  git("update-ref", "refs/remotes/private/main", "HEAD");
  assert.equal(stop().status, 0, stop().stderr);
  write("lib/own.js", "export const own = 1;\n");
  commit("mine");
  const result = stop();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no changelog fragment/);
  assert.doesNotMatch(result.stderr, /Unit tests fail/);
});

test("commits made before the agent's session started are not judged", (t) => {
  const { write, commit, root, state, env } = repo(t);
  write("lib/sum.js", "export const sum = (a, b) => a - b;\n");
  commit("older work");
  const transcript = path.join(state, "session.jsonl");
  const run = (at) => {
    fs.writeFileSync(transcript, `{"type":"summary"}\n{"timestamp":"${new Date(at).toISOString()}"}\n`);
    return spawnSync(process.execPath, [hook], { cwd: root, input: JSON.stringify({ cwd: root, transcript_path: transcript }), encoding: "utf8", env });
  };
  assert.equal(sessionStartedAt(path.join(state, "missing")), null);
  assert.equal(run(Date.now() + 60_000).status, 0);
  assert.equal(run(Date.now() - 60_000).status, 2);
});
