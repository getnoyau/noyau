// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { failedTestFiles, failureFolders, joinParts, parseAffected, partsFor, pickSpecs, SMOKE_SPECS, watchMemory, watchOtherRuns } from "./merge-gate.mjs";
import { describeRed, eachLine, isConfirmedFailure, isSameFailure, landBatch, QueueStop } from "./merge-queue-batch.mjs";
import { cleanMessage, commitVersion, git, mergeKnown, openClone, replayBranch, resetToMain } from "./merge-queue-git.mjs";
import { connectSeconds } from "./suites-queue.mjs";

// --- Batches: a fake gate that is red as long as the tree holds a faulty branch.

// flakyGates: gate runs that fail once whatever the tree holds. movesAt: the merge attempt that finds main moved.
// The replay tests set their own git identities: one inherited from the shell (the integrator's gate settings) would win over them.
for (const key of Object.keys(process.env)) if (/^GIT_(CONFIG|AUTHOR|COMMITTER)_/.test(key)) delete process.env[key];

function fakeQueue({ faulty = [], isMainBroken = false, conflicts = {}, movesAt = 0, flakyGates = 0 } = {}) {
  const state = { main: [], gates: [], ejected: [], merges: 0, flaky: flakyGates };
  const isRed = (kept) => state.flaky-- > 0 || isMainBroken || kept.some((entry) => faulty.includes(entry));
  const gate = async ({ kept }) => { state.gates.push(kept.join("")); return { ok: !isRed(kept), reason: "red", steps: [] }; };
  const ops = {
    prepare: async (entries) => {
      const kept = [];
      const refused = [];
      for (const entry of entries) (conflicts[entry] && [...state.main, ...kept].includes(conflicts[entry]) ? refused.push({ entry, reason: "conflict" }) : kept.push(entry));
      return { kept, refused, main: state.main.join(), tip: [...state.main, ...kept].join() };
    },
    gate,
    confirm: async (prepared, verdict) => (flakyGates ? gate(prepared) : verdict),
    merge: async ({ kept }) => { if (++state.merges === movesAt) { state.main.push("*"); return false; } state.main.push(...kept); return true; },
    isMainRed: async () => isMainBroken,
    eject: async (entry) => { state.ejected.push(entry); },
  };
  return { state, ops };
}

test("command line: an argument a command would ignore is refused before anything is touched", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-merge-queue-args-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const state = path.join(dir, "state");
  for (const [args, ignored] of [[["preview", "a", "b", "c"], "b c"], [["add", "a", "b"], "b"], [["remove", "a", "b"], "b"], [["run", "a"], "a"], [["status", "a"], "a"]]) {
    const done = spawnSync(process.execPath, [path.join(import.meta.dirname, "merge-queue.mjs"), ...args], { encoding: "utf8", env: { ...process.env, NOYAU_MERGE_QUEUE_STATE: state, NOYAU_SUITES_CONFIG: path.join(dir, "none.json") } });
    assert.equal(done.status, 2, `${args.join(" ")}: ${done.stderr}`);
    assert.match(done.stderr, new RegExp(`not also: ${ignored}\n`));
    assert.equal(done.stdout, "");
  }
  assert.equal(fs.existsSync(state), false);
});

test("batch: green branches land together in one gate run", async () => {
  const { state, ops } = fakeQueue();
  await landBatch(["a", "b", "c"], ops);
  assert.deepEqual([state.main, state.gates, state.ejected], [["a", "b", "c"], ["abc"], []]);
});

test("batch: a red one stays queued whole after one gate run, a lone red branch is ejected", async () => {
  const { state, ops } = fakeQueue({ faulty: ["d"] });
  await assert.rejects(landBatch(["a", "b", "c", "d"], ops), (error) => error instanceof QueueStop && /stays queued[\s\S]*red/.test(error.message));
  assert.deepEqual([state.main, state.gates, state.ejected], [[], ["abcd"], []]);
  const lone = fakeQueue({ faulty: ["d"] });
  await landBatch(["d"], lone.ops);
  assert.deepEqual([lone.state.main, lone.state.gates, lone.state.ejected], [[], ["d"], ["d"]]);
});

test("batch: main red on its own stops the queue and ejects nobody", async () => {
  const { state, ops } = fakeQueue({ isMainBroken: true });
  await assert.rejects(landBatch(["a", "b"], ops), QueueStop);
  assert.deepEqual([state.main, state.ejected], [[], []]);
});

test("batch: a conflict with a branch not merged yet waits for the next round, one with main is ejected", async () => {
  const { state, ops } = fakeQueue({ conflicts: { b: "a" } });
  const outcome = await landBatch(["a", "b"], ops);
  assert.deepEqual([state.main, state.ejected, outcome.deferred], [["a"], [], ["b"]]);
  await landBatch(["b"], ops);
  assert.deepEqual(state.ejected, ["b"]);
});

test("batch: when main moves during the gate, the batch is replayed and gated again", async () => {
  const { state, ops } = fakeQueue({ movesAt: 1 });
  await landBatch(["a"], ops);
  assert.deepEqual([state.main, state.gates], [["*", "a"], ["a", "a"]]);
});

test("batch: a lone branch is gated once more before it is ejected for a failure of the machine", async () => {
  const { state, ops } = fakeQueue({ flakyGates: 1 });
  await landBatch(["a"], ops);
  assert.deepEqual([state.main, state.ejected, state.gates], [["a"], [], ["a", "a"]]);
  const step = (name, ok, isConfirmed) => ({ name, ok, isConfirmed, failures: [] });
  assert.equal(isConfirmedFailure({ steps: [step("build", false)] }), false);
  assert.equal(isConfirmedFailure({ steps: [step("build", true), step("unit", false, true)] }), true);
  assert.equal(isConfirmedFailure({ steps: [step("unit", false, true), step("e2e", false, false)] }), false);
  assert.equal(isConfirmedFailure({ steps: [], isExportProblem: true }), true);
});

test("a confirmed failure is told with its tests, their error, the branches that may cause it and their authors", () => {
  const entries = [{ branch: "feat/x", sha: "a".repeat(40), agent: "agent-x" }, { branch: "feat/y", sha: "b".repeat(40), agent: null }, { branch: "feat/z", sha: "c".repeat(40), agent: "agent-z" }];
  const selections = [{ branch: "feat/x", specs: ["e2e/own.spec.mjs"] }, { branch: "feat/y", specs: "all" }, { branch: "feat/z", specs: [] }];
  const told = describeRed({ step: "e2e", failures: [{ id: "e2e/own.spec.mjs:45", title: "own answers, youtube", error: "not signed in" }], logDir: "/runs/1" }, { entries, selections });
  assert.deepEqual(told.agents, ["agent-x"]);
  assert.match(told.text, /^RED in e2e, confirmed by a second run\. .*stays red/);
  assert.match(told.text, /\n- e2e\/own\.spec\.mjs:45 own answers, youtube\n {2}error: not signed in\n {2}may come from: feat\/x@aaaaaaaa \(agent-x\), feat\/y@bbbbbbbb \(author unknown\)\nLogs on the CI machine: \/runs\/1$/);
  const unit = describeRed({ step: "unit", failures: [{ id: "adds", title: "adds" }], logDir: "/runs/1" }, { entries, selections: [] });
  assert.deepEqual(unit.agents, []);
  assert.match(unit.text, /- adds\n {2}may come from: a unit test, any of feat\/x, feat\/y, feat\/z\n/);
  const many = describeRed({ step: "e2e", failures: Array.from({ length: 12 }, (_, line) => ({ id: `e2e/own.spec.mjs:${line}`, title: "t" })), logDir: "/runs/1" }, { entries, selections });
  assert.match(many.text, /\n- … 2 more\n/);
});

test("a line of the gate is read once, whole, however its stream is cut", () => {
  const lines = [];
  const read = eachLine((line) => lines.push(line));
  for (const chunk of ["RED {\"a\"", ":1}\nVER", "DICT {}", "\n\nend"]) read(chunk);
  assert.deepEqual(lines, ["RED {\"a\":1}", "VERDICT {}", ""]);
});

test("a branch is not blamed for failures main has too", () => {
  const verdict = (...ids) => ({ steps: [{ name: "e2e", ok: false, failures: ids.map((id) => ({ id })) }, { name: "unit", ok: true, failures: [] }] });
  assert.equal(isSameFailure(verdict("e2e/a.spec.mjs:3"), verdict("e2e/a.spec.mjs:9", "e2e/b.spec.mjs:1")), true);
  assert.equal(isSameFailure(verdict("e2e/a.spec.mjs:3", "e2e/c.spec.mjs:1"), verdict("e2e/a.spec.mjs:3")), false);
  assert.equal(isSameFailure({ steps: [{ name: "build", ok: false, failures: [] }] }, { steps: [{ name: "build", ok: true, failures: [] }] }), false);
});

// --- Gate

test("gate: affected specs when the tree can tell, else the smoke set and the changed specs", () => {
  const changed = ["e2e/x.spec.mjs", "e2e/gone.spec.mjs", "apps/a.js"];
  assert.deepEqual(pickSpecs({ affected: null, changed, exists: (file) => file !== "e2e/gone.spec.mjs" }), [...SMOKE_SPECS, "e2e/x.spec.mjs"]);
  assert.deepEqual(pickSpecs({ affected: ["e2e/y.spec.mjs"], changed, exists: () => true }), ["e2e/y.spec.mjs"]);
  assert.deepEqual(parseAffected({ status: 0, stdout: "e2e/a.spec.mjs\n\ne2e/b.spec.mjs\n" }), ["e2e/a.spec.mjs", "e2e/b.spec.mjs"]);
  assert.equal(parseAffected({ status: 0, stdout: "all\n" }), "all");
  assert.equal(parseAffected({ status: 1, stdout: "" }), "all");
});

test("gate: the files to rerun come from the test report", () => {
  const tap = "not ok 1 - x\n  ---\n  location: '/w/test/a.test.js:3:1'\n  ...\nnot ok 2 - y\n  ---\n  location: '/w/test/a.test.js:9:1'\n  ...\n";
  assert.deepEqual(failedTestFiles(tap, "/w"), ["test/a.test.js"]);
});

test("gate: only the folders of failed tests are kept, never one outside the results", () => {
  const spec = (status, ...files) => ({ tests: [{ status, results: [{ attachments: files.map((file) => ({ path: file })) }, { attachments: [{ name: "inline" }] }] }] });
  const report = { suites: [{ specs: [spec("expected", "/w/r/green/a.png")], suites: [{ specs: [spec("unexpected", "/w/r/red-main/error-context.md", "/w/r/red-main/shot.png", "/etc/passwd")] }] }] };
  assert.deepEqual(failureFolders(report, "/w/r"), ["red-main"]);
  assert.deepEqual(failureFolders({}, "/w/r"), []);
});

// --- Git

test("commit messages lose AI trailers and keep the rest", () => {
  const message = "fix(x): y\n\nBody by Claude Code users.\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nCo-authored-by: Jane <jane@example.com>\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n";
  assert.equal(cleanMessage(message), "fix(x): y\n\nBody by Claude Code users.\n\nCo-authored-by: Jane <jane@example.com>");
});

test("known UI findings: removals of both sides are kept", () => {
  assert.deepEqual(mergeKnown({ 390: ["a", "b", "c"] }, { 390: ["b", "c"] }, { 390: ["a", "b", "new"] }), { 390: ["b", "new"] });
});

function origin(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-merge-queue-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const work = path.join(root, "work");
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true }); fs.writeFileSync(path.join(work, file), text); };
  const run = (...args) => git(work, ["-c", "user.name=Ann", "-c", "user.email=ann@example.com", ...args]);
  const versions = (version) => {
    write("package.json", `${JSON.stringify({ name: "x", version, scripts: {} }, null, 2)}\n`);
    write("package-lock.json", `${JSON.stringify({ name: "x", version, lockfileVersion: 3, packages: { "": { name: "x", version } } }, null, 2)}\n`);
  };
  const changelog = (...entries) => write("apps/site/changelog.mjs", `export const CHANGELOG = [\n${entries.map((entry) => `  {\n    ${JSON.stringify(entry).slice(1, -1)}\n  },\n`).join("")}];\n`);
  const commit = (message) => { run("add", "-A"); run("commit", "-qm", message); return run("rev-parse", "HEAD"); };
  const text = { title: "T", items: ["First."] };
  const first = { from: "1.0.0", to: "1.0.0", start: "2026-01-01", end: "2026-01-01", en: text, fr: text, es: text, de: text };
  fs.mkdirSync(work);
  run("init", "-q", "-b", "main");
  versions("1.0.0"); changelog(first); write("a.txt", "a\n"); write("changelog.d/README.md", "x\n"); commit("init");
  const clone = openClone(path.join(root, "clone"), { origin: work, user: { name: "Queue", email: "queue@example.com" } });
  // The queue fetches each branch when it is added.
  const queued = (branch) => { git(clone, ["fetch", "-q", "origin", `+refs/heads/${branch}:refs/queue/${branch}`]); return git(clone, ["rev-parse", `refs/queue/${branch}`]); };
  const branch = (name, from = "main") => run("checkout", "-q", "-b", name, from);
  const read = (file) => fs.readFileSync(path.join(clone, file), "utf8");
  const published = async () => (await import(`${pathToFileURL(path.join(clone, "apps/site/changelog.mjs")).href}?${Math.random()}`)).CHANGELOG;
  return { work, clone, write, run, versions, changelog, commit, branch, queued, read, published, first };
}

test("replay: a fragment branch and an old-style one that bumped the version itself end in one version commit", async (t) => {
  const { clone, write, run, versions, changelog, commit, branch, queued, read, published, first } = origin(t);
  branch("new");
  write("b.txt", "b\n"); write("changelog.d/new.json", '{"kind":"patch","en":"Fixed."}'); commit("fix: b\n\nCo-Authored-By: Claude <noreply@anthropic.com>");
  branch("old", "main");
  versions("1.1.0"); changelog({ from: "1.1.0", to: "1.1.0", start: "x", end: "x", en: { title: "Mine", items: ["Feature."] }, fr: { title: "Moi", items: ["F."] } }, first); write("c.txt", "c\n"); commit("feat: c");
  // Main moved on both the version and the changelog meanwhile: the conflict every branch used to meet.
  run("checkout", "-q", "main");
  versions("1.0.5"); changelog({ ...first, to: "1.0.5" }); commit("fix: main moved");
  run("checkout", "-q", "old"); run("merge", "-q", "--no-edit", "-X", "ours", "main");
  write("d.txt", "d\n"); commit("feat: d");

  const main = resetToMain(clone);
  const one = await replayBranch(clone, { sha: queued("new") });
  const two = await replayBranch(clone, { sha: queued("old"), mergedShas: [queued("new")] });
  const release = await commitVersion(clone, [one.legacyNotes, two.legacyNotes].filter(Boolean), { date: "2026-01-09" });

  assert.equal(release.version, "1.1.0");
  assert.deepEqual([read("package.json"), read("package-lock.json")].map((source) => source.match(/"version": "1\.1\.0"/g).length), [1, 2]);
  const [entry, older] = await published();
  assert.deepEqual(entry, { from: "1.1.0", to: "1.1.0", start: "2026-01-09", end: "2026-01-09", en: { title: "Mine", items: ["Fixed.", "Feature."] } });
  assert.equal(older.to, "1.0.5");
  assert.deepEqual(fs.readdirSync(path.join(clone, "changelog.d")), ["README.md"]);
  assert.deepEqual(git(clone, ["log", "--format=%s|%an", "--reverse", `${main}..HEAD`]).split("\n"), ["fix: b|Ann", "feat: c|Ann", "feat: d|Ann", "chore: version 1.1.0|Queue"]);
  assert.equal(git(clone, ["log", "--merges", "--format=%h", `${main}..HEAD`]), "");
  assert.doesNotMatch(git(clone, ["log", "--format=%B", `${main}..HEAD`]), /Claude/);
  assert.equal(git(clone, ["status", "--porcelain"]), "");
  // Only the last commit touches the version.
  assert.equal(git(clone, ["log", "--format=%s", `${main}..HEAD`, "--", "package.json"]), "chore: version 1.1.0");
});

test("replay: a batch gives the same tree each time and in any order, so its proof can be reused; a missing branch gives another", async (t) => {
  const { clone, write, commit, branch, queued } = origin(t);
  for (const name of ["one", "two"]) { branch(name, "main"); write(`${name}.txt`, `${name}\n`); write(`changelog.d/${name}.json`, JSON.stringify({ kind: "patch", en: name })); commit(`fix: ${name}`); }
  const treeOf = async (...names) => {
    resetToMain(clone);
    for (const name of names) await replayBranch(clone, { sha: queued(name) });
    await commitVersion(clone, [], { date: "2026-01-02" });
    return git(clone, ["rev-parse", "HEAD^{tree}"]);
  };
  const tree = await treeOf("one", "two");
  assert.equal(await treeOf("one", "two"), tree);
  assert.equal(await treeOf("two", "one"), tree);
  assert.notEqual(await treeOf("one"), tree);
});

test("replay: a conflicting branch or one without notes is refused and leaves the batch clean", async (t) => {
  const { clone, write, run, commit, branch, queued } = origin(t);
  branch("conflict");
  write("a.txt", "branch\n"); write("changelog.d/conflict.json", '{"kind":"patch","en":[]}'); commit("fix: a");
  branch("silent", "main");
  write("e.txt", "e\n"); commit("fix: e");
  run("checkout", "-q", "main"); write("a.txt", "main\n"); commit("fix: main a");
  const main = resetToMain(clone);
  await assert.rejects(replayBranch(clone, { sha: queued("conflict") }), /fix: a does not apply on main, conflicts in a\.txt/);
  await assert.rejects(replayBranch(clone, { sha: queued("silent") }), /no changelog fragment/);
  assert.equal(git(clone, ["rev-parse", "HEAD"]), main);
  assert.equal(git(clone, ["status", "--porcelain"]), "");
});

test("replay: a branch stacked on one already merged brings only its own commits and notes", async (t) => {
  const { work, clone, write, commit, branch, queued, published } = origin(t);
  branch("base");
  write("b.txt", "1\n"); write("changelog.d/base.json", '{"kind":"minor","en":"Base."}'); commit("feat: base");
  branch("top", "base");
  write("b.txt", "2\n"); write("changelog.d/top.json", '{"kind":"patch","en":"Top."}'); commit("fix: top");
  resetToMain(clone);
  const merged = queued("base");
  await replayBranch(clone, { sha: merged });
  await commitVersion(clone, [], { date: "2026-01-02" });
  git(work, ["checkout", "-q", "--detach"]);
  git(clone, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
  resetToMain(clone);
  const top = await replayBranch(clone, { sha: queued("top"), mergedShas: [merged] });
  assert.equal(top.commits, 1);
  assert.equal(top.legacyNotes, null);
  await commitVersion(clone, [], { date: "2026-01-03" });
  assert.deepEqual((await published())[0].en.items, ["Base.", "Top."]);
});

test("version commit: a fragment that reached main by hand is published, not dropped", async (t) => {
  const { clone, write, run, commit, branch, queued, published } = origin(t);
  write("changelog.d/by-hand.json", '{"kind":"minor","en":"By hand."}'); commit("feat: by hand");
  branch("next");
  write("b.txt", "b\n"); write("changelog.d/next.json", '{"kind":"patch","en":"Next."}'); commit("fix: next");
  run("checkout", "-q", "main");
  resetToMain(clone);
  await replayBranch(clone, { sha: queued("next") });
  const { version } = await commitVersion(clone, [], { date: "2026-01-02" });
  assert.equal(version, "1.1.0");
  assert.deepEqual((await published())[0].en.items, ["By hand.", "Next."]);
});

test("version commit: an English-only entry under a newer one stops the queue", async (t) => {
  const { clone, changelog, commit, first } = origin(t);
  const open = { from: "1.0.1", to: "1.0.1", start: "x", end: "x", en: { title: "Open", items: ["O."] } };
  changelog({ ...first, from: "1.0.2", to: "1.0.2" }, open, first); commit("feat: landed by hand");
  resetToMain(clone);
  await assert.rejects(commitVersion(clone, [], { date: "2026-01-02" }), QueueStop);
});

test("replay: the repository's hooks run on every replayed commit", async (t) => {
  const { clone, write, run, commit, branch, queued } = origin(t);
  write(".githooks/commit-msg", '#!/bin/sh\nif grep -q private "$1"; then echo "BLOCKED private word" >&2; exit 1; fi\n');
  fs.chmodSync(path.join(clone, "..", "work", ".githooks", "commit-msg"), 0o755);
  commit("chore: hooks");
  branch("leak");
  write("b.txt", "b\n"); write("changelog.d/leak.json", '{"kind":"patch","en":[]}'); commit("fix: private name");
  run("checkout", "-q", "main");
  const main = resetToMain(clone);
  await assert.rejects(replayBranch(clone, { sha: queued("leak") }), /refused by the repository's hooks:\nBLOCKED private word/);
  assert.equal(git(clone, ["rev-parse", "HEAD"]), main);
});

test("the e2e in parts gives one outcome: sums, every failure, and a confirmation only when all failed parts have one", () => {
  const part = (more) => ({ ok: true, counts: { passed: 2, failed: 0 }, failures: [], flaky: [], quarantined: [], ...more });
  assert.deepEqual(joinParts([part(), part({ flaky: ["a"] })]), { ok: true, counts: { passed: 4, failed: 0 }, failures: [], flaky: ["a"], quarantined: [], specResults: null });
  const red = part({ ok: false, failures: [{ id: "x" }], isConfirmed: true });
  assert.equal(joinParts([part(), red]).ok, false);
  assert.equal(joinParts([part(), red]).isConfirmed, true);
  assert.deepEqual(joinParts([red, part({ ok: false, failures: [{ id: "y" }] })]), { ok: false, isConfirmed: false, counts: { passed: 4, failed: 0 }, failures: [{ id: "x" }, { id: "y" }], flaky: [], quarantined: [], specResults: null });
  assert.equal(joinParts([part(), { ok: false, failures: [] }]).isConfirmed, false, "a part that gave no report is never a confirmed failure");
  // A spec file can be split between two parts: both count. One missing report and none of it can be kept later.
  const results = (over) => ({ passed: 0, skipped: 0, failed: 0, ...over });
  const [one, two] = [{ a: results({ passed: 1 }), b: results({ passed: 2 }) }, { a: results({ failed: 1 }) }].map((specResults) => part({ specResults }));
  assert.deepEqual(joinParts([one, two]).specResults, { a: results({ passed: 1, failed: 1 }), b: results({ passed: 2 }) });
  assert.equal(joinParts([one, part({ ok: false, specResults: null })]).specResults, null);
});

test("a machine that starts on demand gets the time to start", () => {
  assert.equal(connectSeconds({ onDemand: true }), 1200);
  assert.equal(connectSeconds({}), 10);
});

test("a large selection of specs runs in parts like the full e2e, a small one in a single pass", () => {
  assert.deepEqual([0, 1, 90, 91, 339, 900].map((selected) => partsFor(selected, 4)), [4, 1, 1, 2, 4, 4]);
  assert.deepEqual([0, 339].map((selected) => partsFor(selected, 1)), [1, 1], "a larger machine never splits");
});

test("the gate keeps the lowest available memory and the highest swap of its run", () => {
  const at = (available, swapFree) => `MemTotal:  8000000 kB\nMemAvailable:   ${available * 1024} kB\nSwapTotal:  ${1000 * 1024} kB\nSwapFree:  ${swapFree * 1024} kB\n`;
  const contents = [at(5000, 1000), at(1800, 900), at(4000, 950)];
  let second = 0;
  const memory = watchMemory(() => contents.shift(), () => `t${second += 1}`);
  for (let i = 0; i < 3; i += 1) memory.sample();
  assert.deepEqual(memory.result(), { lowestAvailableMb: 1800, lowestAvailableAt: "t2", highestSwapMb: 100 });
});

test("a verdict names the other runs seen on the machine, without the gate's own processes, waiting shells or the automatic suites", () => {
  const seen = [
    [{ cwd: "/home/ci/queue/work", name: "node", mb: 900 }, { cwd: "/home/ci/ci-late", name: "flock", mb: 2 }, { cwd: "/home/ci/noyau-suites", name: "node", mb: 60 }],
    [{ cwd: "/home/ci/ci-other", name: "node", mb: 200 }, { cwd: "/home/ci/ci-other/apps", name: "chrome-headless-shell", mb: 300 }, { cwd: "/home/ci", name: "node", mb: 50 }],
    [{ cwd: "/home/ci/ci-other", name: "npm", mb: 100 }, { cwd: "/tmp/x", name: "node", mb: 40 }],
  ];
  let second = 0;
  const others = watchOtherRuns(() => seen.shift(), { home: "/home/ci", own: "queue", now: () => `t${second += 1}` });
  for (let i = 0; i < 3; i += 1) others.sample();
  assert.deepEqual(others.result(), [{ folder: "ci-other", firstSeenAt: "t2", lastSeenAt: "t3", peakMb: 500 }]);
});
