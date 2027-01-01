// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { failureKeys, landBatch, QueueStop } from "./merge-queue-batch.mjs";
import { commitVersion, git, openClone, replayBranch, resetToMain } from "./merge-queue-git.mjs";

// --- Batches: a fake gate that is red as long as the tree holds a faulty branch. movesAt: the merge attempt that finds main moved.

// The replay tests set their own git identities: one inherited from the shell (the integrator's gate settings) would win over them.
for (const key of Object.keys(process.env)) if (/^GIT_(CONFIG|AUTHOR|COMMITTER)_/.test(key)) delete process.env[key];

const FAILURE = "e2e/a.spec.mjs:3";

// brokenBy: the failure each faulty branch brings. vanishes: what fails in the gate passes when run again on its own.
function fakeQueue({ brokenBy = {}, isMainBroken = false, conflicts = {}, movesAt = 0, vanishes = false } = {}) {
  const state = { main: [], gates: [], repeats: 0, ejected: {}, merges: 0 };
  const failing = (kept) => [...new Set([...(isMainBroken ? [FAILURE] : []), ...kept.map((entry) => brokenBy[entry]).filter(Boolean)])];
  const verdictOf = (failures) => ({ ok: !failures.length, reason: "red", steps: [{ name: "e2e", ok: !failures.length, failures: failures.map((id) => ({ id, title: "t" })) }] });
  const ops = {
    prepare: async (entries) => {
      const kept = [];
      const refused = [];
      for (const entry of entries) (conflicts[entry] && [...state.main, ...kept].includes(conflicts[entry]) ? refused.push({ entry, reason: "conflict" }) : kept.push(entry));
      return { kept, refused, main: state.main.join(), tip: [...state.main, ...kept].join() };
    },
    gate: async ({ kept }) => { state.gates.push(kept.join("")); return verdictOf(failing(kept)); },
    confirm: async (_prepared, verdict) => verdict,
    merge: async ({ kept }) => { if (++state.merges === movesAt) { state.main.push("*"); return false; } state.main.push(...kept); return true; },
    failuresOf: async (entries) => { state.repeats += 1; return failureKeys(verdictOf(vanishes ? [] : failing(entries))); },
    eject: async (entry, reason) => { state.ejected[entry] = reason; },
  };
  return { state, ops };
}

test("batch: green branches land together in one gate run", async () => {
  const { state, ops } = fakeQueue();
  await landBatch(["a", "b", "c"], ops);
  assert.deepEqual([state.main, state.gates, state.ejected], [["a", "b", "c"], ["abc"], {}]);
});

test("batch: each red branch leaves with its own failure only, and the others land in the next gate run", async () => {
  const { state, ops } = fakeQueue({ brokenBy: { b: "e2e/b.spec.mjs:7", e: "e2e/e.spec.mjs:9" } });
  await landBatch(["a", "b", "c", "d", "e"], ops);
  assert.deepEqual([state.main, state.gates], [["a", "c", "d"], ["abcde", "acd"]]);
  assert.deepEqual(state.ejected, { b: "- [e2e] e2e/b.spec.mjs:7 t", e: "- [e2e] e2e/e.spec.mjs:9 t" });
  assert.ok(state.repeats <= 9, `${state.repeats} partial runs`);
  const lone = fakeQueue({ brokenBy: { d: FAILURE } });
  await landBatch(["d"], lone.ops);
  assert.deepEqual([lone.state.main, lone.state.gates, Object.keys(lone.state.ejected)], [[], ["d"], ["d"]]);
});

test("batch: main red on its own, or a failure that does not come back, stops the queue: nobody is blamed and nothing lands", async () => {
  for (const [options, message] of [[{ isMainBroken: true }, /main itself is red/], [{ brokenBy: { a: FAILURE }, vanishes: true }, /passed when run again/]]) {
    const { state, ops } = fakeQueue(options);
    await assert.rejects(landBatch(["a", "b"], ops), (error) => error instanceof QueueStop && message.test(error.message));
    assert.deepEqual([state.main, state.ejected, state.gates], [[], {}, ["ab"]]);
  }
});

test("batch: when main moves during the gate, the batch is replayed and gated again", async () => {
  const { state, ops } = fakeQueue({ movesAt: 1 });
  await landBatch(["a"], ops);
  assert.deepEqual([state.main, state.gates], [["*", "a"], ["a", "a"]]);
});

// --- Gate

// --- Git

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

test("replay: a patch branch cut from a newer main stays a patch, even with an older merged branch in its history", async (t) => {
  const { clone, write, run, versions, changelog, commit, branch, queued, first } = origin(t);
  branch("merged");
  write("m.txt", "m\n"); commit("fix: m");
  // This one landed under its own SHA, so every later branch contains it; main then went up by a minor version.
  run("checkout", "-q", "main"); run("merge", "-q", "--ff-only", "merged");
  versions("1.1.0"); changelog({ from: "1.1.0", to: "1.1.0", start: "x", end: "x", en: { title: "Main", items: ["Already out."] } }, first); commit("chore: version 1.1.0");
  branch("late");
  write("l.txt", "l\n"); write("changelog.d/late.json", '{"kind":"patch","en":"Late."}'); commit("fix: l");

  resetToMain(clone);
  const { legacyNotes, commits } = await replayBranch(clone, { sha: queued("late"), mergedShas: [queued("merged")] });
  assert.deepEqual([legacyNotes, commits], [null, 1]);
  assert.equal((await commitVersion(clone, [], { date: "2026-01-02" })).version, "1.1.1");
});

test("replay: a branch stacked on a merged one, with main taken in later, brings its own commits and note only", async (t) => {
  const { clone, write, run, versions, commit, branch, queued, read } = origin(t);
  branch("lower");
  write("s.txt", "one\n"); write("changelog.d/lower.json", '{"kind":"minor","en":"Lower."}'); commit("feat: lower");
  branch("upper", "lower");
  write("s.txt", "two\n"); write("changelog.d/upper.json", '{"kind":"patch","en":"Upper."}'); commit("fix: upper");
  // The lower branch landed under another SHA, its fragment used by the version commit.
  run("checkout", "-q", "main"); versions("1.1.0"); write("s.txt", "one\n"); commit("feat: lower, replayed");
  run("checkout", "-q", "upper"); run("merge", "-q", "--no-edit", "-X", "ours", "main");

  resetToMain(clone);
  const { legacyNotes, commits } = await replayBranch(clone, { sha: queued("upper"), mergedShas: [queued("lower")] });
  assert.deepEqual([legacyNotes, commits, read("s.txt")], [null, 1, "two\n"]);
  assert.deepEqual(fs.readdirSync(path.join(clone, "changelog.d")).sort(), ["README.md", "upper.json"]);
});

test("replay: refused and left clean when the replayed commits would not give the branch's own content", async (t) => {
  const { clone, write, run, commit, branch, queued } = origin(t);
  branch("inside-merge");
  write("f.txt", "f\n"); write("changelog.d/f.json", '{"kind":"patch","en":"F."}'); commit("fix: f");
  run("checkout", "-q", "main"); write("g.txt", "g\n"); commit("fix: g");
  // A change made inside the merge commit itself belongs to none of the replayed commits.
  run("checkout", "-q", "inside-merge"); run("merge", "-q", "--no-commit", "--no-ff", "main"); write("g.txt", "changed\n"); commit("merge main");
  const main = resetToMain(clone);
  await assert.rejects(replayBranch(clone, { sha: queued("inside-merge") }), /do not give the branch's own content in g\.txt/);
  assert.equal(git(clone, ["rev-parse", "HEAD"]), main);
  assert.equal(git(clone, ["status", "--porcelain"]), "");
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
