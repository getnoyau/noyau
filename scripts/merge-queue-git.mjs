#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Merge queue, Git side (docs/merge-queue.md): replays branches on main in the queue's own clone and writes the version
// commit. Also the merge driver of that clone: node merge-queue-git.mjs merge-version <base> <ours> <theirs>
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { QueueStop } from "./merge-queue-batch.mjs";
import { bumpVersion, FRAGMENT_DIR, highestKind, isFragmentPath, isOpenEntry, legacyFragment, nextEntry, parseFragment, readFragments, setVersion, writeEntry } from "./changelog-fragments.mjs";
import { isMainScript } from "./main-script.mjs";

const SELF = fileURLToPath(import.meta.url);
const CHANGELOG_FILE = "apps/site/changelog.mjs";
const VERSION_FILES = ["package.json", "package-lock.json"];
// Generated and signed from the skills themselves: rebuilt after the replay, never merged.
const CATALOG_FILES = ["catalog/skills/index.json", "catalog/skills/index.json.sig"];
const AI_NAME = /claude|anthropic|openai|codex|copilot|cursor|devin|gemini|antigravity|chatgpt/i;
const ATTRIBUTES = [
  ...VERSION_FILES.map((file) => `/${file} merge=noyau-version`),
  `/${CHANGELOG_FILE} merge=noyau-changelog`,
  ...CATALOG_FILES.map((file) => `/${file} merge=noyau-ours`),
];

/** Why a branch cannot be merged; its author gets the message. */
export class BranchError extends Error {}

export function git(cwd, args, { input, env } = {}) {
  return execFileSync("git", args, { cwd, encoding: "utf8", input, maxBuffer: 1 << 28, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], env: { ...process.env, ...env } }).trim();
}

const succeeds = (cwd, args) => spawnSync("git", args, { cwd, stdio: "ignore" }).status === 0;
const show = (cwd, rev, file) => execFileSync("git", ["show", `${rev}:${file}`], { cwd, encoding: "utf8", maxBuffer: 1 << 28 });

/** Commit message without AI co-authors or "Generated with" lines. */
export function cleanMessage(message) {
  return message.split("\n")
    .filter((line) => !(/^\s*co-authored-by:/i.test(line) && AI_NAME.test(line)) && !(/^\W*generated (with|by)\b/i.test(line) && AI_NAME.test(line)))
    .join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Creates or updates the queue's clone; nothing in it is shared with the agents' worktrees. */
export function openClone(directory, { origin, reference, user }) {
  if (!fs.existsSync(path.join(directory, ".git"))) {
    fs.mkdirSync(path.dirname(directory), { recursive: true });
    git(path.dirname(directory), ["clone", "--quiet", "--no-checkout", ...(reference ? ["--reference-if-able", reference, "--dissociate"] : []), origin, directory]);
  }
  const config = {
    "user.name": user.name,
    "user.email": user.email,
    // The repository's own hooks check every replayed commit (public hygiene, AI attribution).
    "core.hooksPath": ".githooks",
    "merge.noyau-version.driver": `"${process.execPath}" "${SELF}" merge-version %O %A %B`,
    "merge.noyau-ours.driver": "true",
  };
  for (const [key, value] of Object.entries(config)) git(directory, ["config", key, value]);
  fs.mkdirSync(path.join(directory, ".git", "info"), { recursive: true });
  fs.writeFileSync(path.join(directory, ".git", "info", "attributes"), `${ATTRIBUTES.join("\n")}\n`);
  return directory;
}

/** Puts the clone on origin's main, clean. Returns its SHA. */
export function resetToMain(clone) {
  git(clone, ["fetch", "--quiet", "origin", "+refs/heads/main:refs/remotes/origin/main"]);
  git(clone, ["checkout", "--quiet", "--force", "--detach", "refs/remotes/origin/main"]);
  git(clone, ["clean", "-ffdq"]);
  return git(clone, ["rev-parse", "HEAD"]);
}

async function changelogAt(clone, rev) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-changelog-"));
  try {
    const file = path.join(directory, "changelog.mjs");
    fs.writeFileSync(file, show(clone, rev, CHANGELOG_FILE));
    return (await import(pathToFileURL(file).href)).CHANGELOG;
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const versionAt = (clone, rev) => JSON.parse(show(clone, rev, "package.json")).version;

const byVersion = (a, b) => a.localeCompare(b, "en", { numeric: true });

// Checks that a branch brings a fragment. Returns the notes of an old-style branch that bumped the version itself, or null.
async function branchNotes(clone, { bases, sha, commits }) {
  const names = (rev) => (git(clone, ["ls-tree", "--name-only", rev, `${FRAGMENT_DIR}/`]) || "").split("\n").filter(isFragmentPath);
  const before = new Set(bases.flatMap(names));
  const base = [...bases].sort((a, b) => byVersion(versionAt(clone, a), versionAt(clone, b))).at(-1);
  const added = names(sha).filter((file) => !before.has(file));
  const [baseVersion, version] = [versionAt(clone, base), versionAt(clone, sha)];
  const legacy = legacyFragment({ base: { version: baseVersion, changelog: await changelogAt(clone, base) }, branch: { version, changelog: await changelogAt(clone, sha) } });
  if (legacy && !commits.some((commit) => versionAt(clone, commit) !== versionAt(clone, `${commit}^`))) {
    throw new BranchError(`its version is ${version} and its base ${base.slice(0, 9)} has ${baseVersion}, but none of its own commits changes the version: wrong base. Rebase the branch on origin/main`);
  }
  const fragments = added.map((file) => parseFragment(show(clone, sha, file), file));
  if (!fragments.length && !legacy) throw new BranchError(`no changelog fragment: run node scripts/changelog-fragments.mjs new --kind patch|minor "What changes for users."`);
  return { legacyNotes: legacy?.items.length || !fragments.length ? legacy : null, isLegacy: Boolean(legacy) };
}

// Where the branch's own work starts: the newest commits it shares with main or with a branch already merged. Several when
// it is stacked on a merged branch and took main in later.
function basesOf(clone, sha, known) {
  const own = git(clone, ["rev-list", "--boundary", "--stdin"], { input: [sha, "^refs/remotes/origin/main", ...known.map((other) => `^${other}`)].join("\n") });
  const shared = own.split("\n").filter((line) => line.startsWith("-")).map((line) => line.slice(1));
  return git(clone, ["merge-base", "--independent", ...shared]).split("\n");
}

// The same work as one three-way merge, without the list of commits: a wrong base, a commit left out or a change made
// inside a merge commit gives another tree. Returns the files that differ, or null when that merge has conflicts.
function unlikeMerge(clone, { start, sha, bases, isLegacy }) {
  const merge = (base, ours, theirs) => {
    const result = spawnSync("git", ["-c", `merge.noyau-changelog.driver=${changelogDriver(isLegacy)}`, "merge-tree", "--write-tree", "--name-only", "--no-messages", `--merge-base=${base}`, ours, theirs], { cwd: clone, encoding: "utf8" });
    return result.status === 0 ? result.stdout.trim() : null;
  };
  let [base] = bases;
  for (const other of bases.slice(1)) {
    base = merge(git(clone, ["merge-base", base, other]), base, other);
    if (!base) return null;
    base = git(clone, ["commit-tree", base, "-p", bases[0], "-p", other, "-m", "base"]);
  }
  const expected = merge(base, start, sha);
  if (!expected) return null;
  const ignored = [...CATALOG_FILES, ...(isLegacy ? [CHANGELOG_FILE] : [])];
  return git(clone, ["diff", "--name-only", "--no-renames", expected, "HEAD"]).split("\n").filter((file) => file && !ignored.includes(file)
    && !(VERSION_FILES.includes(file) && setVersion(show(clone, expected, file), "0.0.0") === setVersion(show(clone, "HEAD", file), "0.0.0")));
}

// An old-style branch edits the changelog itself: its notes are read apart, main's file stays.
const changelogDriver = (isLegacy) => (isLegacy ? "true" : "git merge-file --marker-size=%L %A %O %B");

/** Replays a branch's own commits on HEAD (no merge commit, AI trailers removed). Returns { legacyNotes, commits }; its fragments are in the tree. */
export async function replayBranch(clone, { sha, mergedShas = [] }) {
  const start = git(clone, ["rev-parse", "HEAD"]);
  // A branch stacked on one already merged: its first commits are on main under other SHAs.
  const present = git(clone, ["cat-file", "--batch-check=%(objecttype)"], { input: mergedShas.join("\n") }).split("\n");
  const known = mergedShas.filter((_, index) => present[index] === "commit");
  const commits = git(clone, ["rev-list", "--reverse", "--topo-order", "--no-merges", "--right-only", "--cherry-pick", `HEAD...${sha}`, ...known.map((other) => `^${other}`)]).split("\n").filter(Boolean);
  if (!commits.length) throw new BranchError("nothing to merge: its commits are already on main");
  const bases = basesOf(clone, sha, known);
  let notes;
  try {
    notes = await branchNotes(clone, { bases, sha, commits });
  } catch (error) {
    throw new BranchError(error.message);
  }
  const version = versionAt(clone, "HEAD");
  let replayed = 0;
  try {
    for (const commit of commits) replayed += replayCommit(clone, commit, { version, isLegacy: notes.isLegacy });
    if (!replayed) throw new BranchError("nothing to merge: main already has these changes");
    const unlike = unlikeMerge(clone, { start, sha, bases, isLegacy: notes.isLegacy });
    if (!unlike) throw new BranchError("its replayed commits cannot be checked against a merge of the branch, which has conflicts. Rebase the branch on origin/main");
    if (unlike.length) throw new BranchError(`its replayed commits do not give the branch's own content in ${unlike.join(", ")}: a change made inside a merge commit, or a wrong base. Put that change in a commit of its own, or rebase the branch on origin/main`);
  } catch (error) {
    git(clone, ["reset", "--quiet", "--hard", start]);
    git(clone, ["clean", "-ffdq"]);
    throw error;
  }
  return { legacyNotes: notes.legacyNotes, commits: replayed };
}

function replayCommit(clone, commit, { version, isLegacy }) {
  const subject = git(clone, ["log", "-1", "--format=%h %s", commit]);
  const pick = spawnSync("git", ["-c", `merge.noyau-changelog.driver=${changelogDriver(isLegacy)}`, "cherry-pick", "--no-commit", commit], { cwd: clone, encoding: "utf8" });
  const unmerged = git(clone, ["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);
  if (pick.status !== 0 || unmerged.length) throw new BranchError(`commit ${subject} does not apply on main${unmerged.length ? `, conflicts in ${unmerged.join(", ")}` : `: ${pick.stderr.trim().split("\n")[0]}`}. Rebase the branch on origin/main`);
  for (const file of VERSION_FILES) {
    const text = fs.readFileSync(path.join(clone, file), "utf8");
    if (setVersion(text, version) !== text) fs.writeFileSync(path.join(clone, file), setVersion(text, version));
  }
  if (isLegacy) git(clone, ["checkout", "--quiet", "HEAD", "--", CHANGELOG_FILE]);
  git(clone, ["add", "-A"]);
  if (succeeds(clone, ["diff", "--cached", "--quiet"])) return 0; // only a version bump, or already on main
  const [name, email, date] = git(clone, ["log", "-1", "--format=%an%x00%ae%x00%aI", commit]).split("\0");
  const message = cleanMessage(git(clone, ["log", "-1", "--format=%B", commit]));
  try {
    git(clone, ["commit", "--quiet", "--cleanup=verbatim", "-F", "-"], { input: `${message}\n`, env: { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date } });
  } catch (error) {
    throw new BranchError(`commit ${subject} is refused by the repository's hooks:\n${String(error.stderr).trim()}`);
  }
  return 1;
}

/**
 * Version, lock file and changelog entry in one commit on top of the replayed branches. Every fragment of the tree is
 * consumed, one that reached main by hand included, plus the notes of old-style branches.
 */
export async function commitVersion(clone, legacyNotes, { date, extraFiles = async () => {} }) {
  const fragments = [...readFragments(clone), ...legacyNotes];
  const version = bumpVersion(versionAt(clone, "HEAD"), highestKind(fragments.map((fragment) => fragment.kind)));
  const changelog = await changelogAt(clone, "HEAD");
  if (changelog.slice(1).some(isOpenEntry)) throw new QueueStop(`${CHANGELOG_FILE}: an English-only entry sits under a newer one on main. Fold it into the newest entry (docs/merge-queue.md, By hand), then run again`);
  const entry = nextEntry(changelog, fragments, { version, date });
  const edit = (file, change) => fs.writeFileSync(path.join(clone, file), change(fs.readFileSync(path.join(clone, file), "utf8")));
  for (const file of VERSION_FILES) edit(file, (text) => setVersion(text, version));
  edit(CHANGELOG_FILE, (text) => writeEntry(text, entry, { isReplacing: isOpenEntry(changelog[0]) }));
  const directory = path.join(clone, FRAGMENT_DIR);
  for (const name of fs.existsSync(directory) ? fs.readdirSync(directory) : []) if (name.endsWith(".json")) fs.rmSync(path.join(directory, name));
  await extraFiles();
  git(clone, ["add", "-A"]);
  git(clone, ["commit", "--quiet", "-m", `chore: version ${version}`]);
  return { version, entry, sha: git(clone, ["rev-parse", "HEAD"]) };
}

function mergeVersion([baseFile, oursFile, theirsFile]) {
  const read = (file) => fs.readFileSync(file, "utf8");
  const version = JSON.parse(read(oursFile)).version;
  for (const file of [baseFile, theirsFile]) fs.writeFileSync(file, setVersion(read(file), version));
  return spawnSync("git", ["merge-file", "--quiet", oursFile, baseFile, theirsFile]).status;
}

if (isMainScript(import.meta.url) && process.argv[2] === "merge-version") {
  process.exitCode = mergeVersion(process.argv.slice(3));
}
