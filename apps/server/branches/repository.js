// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What Noyau reads in a repository to see two branches contradict each other. It never changes a file, a branch, the
// stash or the repository's objects: a trial merge writes in a folder of its own, removed right after.
import { git, repoTop } from "../git-review.js";
import { projectExecFile } from "../project-exec.js";

// Every branch touches these, and a release rewrites them: a conflict there says nothing about the work.
const SHARED_FILES = /(?:^|\/)(?:changelog\.d\/.*|changelog\.(?:md|mjs)|package\.json|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|composer\.lock|cargo\.lock|poetry\.lock)$/i;
const DAY_S = 24 * 3600;
// The object folder is made where git itself runs: isolated agents have their own rights and their own /tmp.
// With three commits the first two are merged, then the third on top, as a delivery would do it: compared directly, two
// branches that left main at different times seem to contradict each other over what main already holds.
const TRIAL = `dir=$(mktemp -d) || exit 125
trap 'rm -rf "$dir"' EXIT
trap 'exit 143' TERM INT HUP
export GIT_OBJECT_DIRECTORY="$dir"
merge() { git merge-tree --write-tree --name-only --no-messages "$@"; }
first=$1 second=$2
if [ $# = 3 ]; then
  tree=$(merge "$1" "$2"); code=$?
  [ "$code" = 1 ] && printf '\\nexit 0\\n' && exit
  [ "$code" = 0 ] || exit "$code"
  first=$(git commit-tree "$tree" -p "$1" -p "$2" -m trial) || exit
  second=$3
fi
merge -z "$first" "$second"; code=$?
[ "$code" -le 1 ] || exit "$code"
printf '\\nexit %s\\n' "$code"`;
const TRIAL_AUTHOR = Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((role) => [[`GIT_${role}_NAME`, "Noyau"], [`GIT_${role}_EMAIL`, "noyau@localhost"]]));

/** @typedef {{ cwd: string, key: string, objects: string, main: { branch: string, sha: string }, tips: { branch: string, sha: string, atMs: number }[], folders: { branch: string, path: string }[] }} Repository */

const lines = (/** @type {string | null} */ text) => (text || "").split("\n").filter(Boolean);
// Agents come first on this computer. cwd: behind "nice" the sandbox no longer sees git's own -C, and an untrusted project must stay inside it.
const calmlyIn = (/** @type {string} */ cwd) => (/** @type {string} */ file, /** @type {string[]} */ args, /** @type {any} */ options) => projectExecFile("nice", ["-n", "19", file, ...args], { ...options, cwd });
// No lock, no download: a read stays a read, in a partial clone too.
const READ_ONLY = { GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1" };
/** @param {string} cwd @param {string[]} args @returns {Promise<string | null>} */
const ask = (cwd, args) => git(cwd, args, { run: calmlyIn(cwd), env: READ_ONLY, allowFail: true });

/** Branches as delivered: those of the remote, or the local ones without a remote. Null when there is nothing to compare. @param {string} folder @returns {Promise<Repository | null>} */
export async function readRepository(folder) {
  const cwd = await repoTop(folder);
  if (!cwd) return null;
  const [paths, remotes, worktrees] = await Promise.all([
    ask(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir", "--git-path", "objects"]),
    ask(cwd, ["remote"]),
    ask(cwd, ["worktree", "list", "--porcelain"]),
  ]);
  const [key, objects] = lines(paths);
  if (!key || !objects) return null;
  const names = lines(remotes);
  const remote = names.includes("origin") ? "origin" : names[0];
  const root = remote ? `refs/remotes/${remote}/` : "refs/heads/";
  const head = remote ? (await ask(cwd, ["symbolic-ref", "--quiet", `${root}HEAD`]))?.trim().slice(root.length) : null;
  const tips = lines(await ask(cwd, ["for-each-ref", "--format=%(refname)%09%(objectname)%09%(committerdate:unix)%09%(symref)", root]))
    .map((line) => line.split("\t")).filter(([, , , symref]) => !symref)
    .map(([ref, sha, at]) => ({ branch: ref.slice(root.length), sha, atMs: Number(at) * 1000 }));
  const main = [head, "main", "master"].map((name) => tips.find((tip) => tip.branch === name)).find(Boolean);
  if (!main) return null;
  const folders = (worktrees || "").split("\n\n").map((block) => ({ path: block.match(/^worktree (.+)$/m)?.[1] || "", branch: block.match(/^branch refs\/heads\/(.+)$/m)?.[1] || "" })).filter((item) => item.path && item.branch);
  return { cwd, key, objects, main, tips: tips.filter((tip) => tip !== main), folders };
}

/** What a branch changes since it left the main one, without the files every branch touches. @param {Repository} repo @param {string} sha */
export async function changedFiles(repo, sha) {
  const text = await ask(repo.cwd, ["diff", "--name-only", "--no-renames", "-z", `${repo.main.sha}...${sha}`]);
  return text === null ? null : text.split("\0").filter((file) => file && !SHARED_FILES.test(file));
}

/**
 * Merges commits in order without keeping the result. Null when git cannot tell: older than 2.38, no common history.
 * @param {Repository} repo @param {[string, string] | [string, string, string]} commits three: only what the last one contradicts
 * @returns {Promise<{ tree: string, files: string[] } | null>}
 */
export async function trialMerge(repo, commits) {
  const run = (/** @type {string} */ file, /** @type {string[]} */ args, /** @type {any} */ options) => calmlyIn(repo.cwd)("sh", ["-c", TRIAL, file, ...args.slice(-commits.length)], options);
  const text = await git(repo.cwd, commits, { run, env: { ...READ_ONLY, ...TRIAL_AUTHOR, GIT_DIR: repo.key, GIT_ALTERNATE_OBJECT_DIRECTORIES: repo.objects }, allowFail: true });
  const end = text?.match(/\nexit ([01])\n$/);
  if (!text || !end) return null;
  const [tree, ...files] = text.slice(0, end.index).split("\0").filter(Boolean);
  return { tree, files: end[1] === "1" ? files : [] };
}

/** The files two branches both changed and that conflict whichever is delivered first. Null: unknown. @param {Repository} repo @param {string} ours @param {string} theirs */
export async function conflictBetween(repo, ours, theirs) {
  const [mine, other] = await Promise.all([changedFiles(repo, ours), changedFiles(repo, theirs)]);
  if (!mine || !other) return null;
  let files = mine.filter((file) => other.includes(file));
  for (const [first, second] of [[ours, theirs], [theirs, ours]]) {
    if (!files.length) return [];
    const merged = await trialMerge(repo, [repo.main.sha, first, second]);
    if (!merged) return null;
    files = files.filter((file) => merged.files.includes(file));
  }
  return files;
}

/** Its work is on the main branch: merged, replayed one by one by a queue or a rebase, or squashed. @param {Repository} repo @param {string} sha */
export async function hasLanded(repo, sha) {
  const format = "--format=%at%x09%ae%x09%s";
  const own = lines(await ask(repo.cwd, ["log", "--no-merges", format, `${repo.main.sha}..${sha}`]));
  if (!own.length) return (await ask(repo.cwd, ["merge-base", "--is-ancestor", sha, repo.main.sha])) !== null;
  const since = Math.min(...own.map((line) => Number(line.split("\t")[0]))) - DAY_S;
  const landed = new Set(lines(await ask(repo.cwd, ["log", "--no-merges", `--since=@${since}`, format, repo.main.sha])));
  if (own.every((line) => landed.has(line))) return true;
  const merged = await trialMerge(repo, [repo.main.sha, sha]);
  return Boolean(merged && !merged.files.length && merged.tree === (await ask(repo.cwd, ["rev-parse", `${repo.main.sha}^{tree}`]))?.trim());
}

/** The files of a branch that no longer fit on the main one. Null: unknown. @param {Repository} repo @param {string} sha */
export async function conflictWithMain(repo, sha) {
  const [own, merged] = await Promise.all([changedFiles(repo, sha), trialMerge(repo, [repo.main.sha, sha])]);
  return own && merged && merged.files.filter((file) => own.includes(file));
}
