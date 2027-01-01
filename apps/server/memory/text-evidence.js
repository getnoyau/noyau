// SPDX-License-Identifier: AGPL-3.0-only
// What a text says about the repository and is no longer so: a file it names that was deleted, a change it calls unmerged that has
// landed. A few git reads for all the texts of a project, no model. In doubt, nothing is held against a text.
import fs from "node:fs/promises";
import path from "node:path";
import { projectExecFile } from "../project-exec.js";

const GIT_TIMEOUT_MS = 10_000;
const GIT_MAX_BYTES = 32 * 1024 * 1024;
const LANDED_COMMITS = 8000;
const MAX_PATHS = 200;
const MAX_REFS = 60;
const FILE = /(?<![\w~/.:@$}>-])(?:\.?[\w@-][\w.@-]*\/)+[\w.@-]*\w\.[a-z]\w{0,7}(?![\w/*])/gi;
const REF = /(?<![\w/.-])(?:([0-9a-f]{7,40})|((?:feat|feature|fix|docs|chore|test|refactor|perf|hotfix|release)\/[\w./-]*\w))(?![\w/-])/g;
const WAITS = /not (?:yet )?(?:been )?merged|unmerged|awaiting|waits? for|waiting|accepted for|sent (?:to|for)|ready to merge|to be merged|still held|on hold|not yet|only then merge|pas (?:encore )?(?:fusionn|merg)|en attente/i;
// "scripts/old.sh was removed" stays true once the file is gone.
const SAYS_GONE = /\b(?:removed|deleted|gone|no longer|replaced|renamed|moved|dropped)\b|supprim|retir|remplac|renomm|n'existe plus/i;

const git = async (cwd, args) => (await projectExecFile("git", ["-C", cwd, ...args], { timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BYTES })).stdout;
const gitOrNull = (cwd, args) => git(cwd, args).catch(() => null);
const sentencesOf = (text) => text.split(/(?<=[.;!?])\s+/);

const filesIn = (text) => [...new Set(sentencesOf(text).filter((sentence) => !SAYS_GONE.test(sentence)).flatMap((sentence) => sentence.match(FILE) || []))].filter((file) => !file.includes(".."));
const refsIn = (text) => (WAITS.test(text) ? [...new Set([...text.matchAll(REF)].map((match) => match[1] || match[2]))] : []);

async function mainRef(cwd) {
  const remote = (await gitOrNull(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]))?.trim();
  for (const ref of [remote, "origin/main", "origin/master", "HEAD"].filter(Boolean)) {
    if (await gitOrNull(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])) return ref;
  }
  return null;
}

// Files the main branch had and no longer has. One it never had belongs to another place; one that is still there under a parent
// folder ("From src/: core/init.php") is written from that folder.
async function deletedFiles(cwd, main, files) {
  if (!files.length) return new Set();
  const tree = `\0${await git(cwd, ["ls-tree", "-r", "--full-tree", "--name-only", "-z", main])}`;
  const isInTree = (file) => tree.includes(`\0${file}\0`) || tree.includes(`/${file}\0`);
  const onDisk = await Promise.all(files.map((file) => fs.access(path.join(cwd, file)).then(() => true, () => false)));
  const absent = files.filter((file, index) => !isInTree(file) && !onDisk[index]).slice(0, MAX_PATHS);
  if (!absent.length) return new Set();
  const log = await git(cwd, ["log", main, "--format=", "--name-only", "--no-renames", "--diff-filter=D", "-z", "--", ...absent.map((file) => `:(top)${file}`)]);
  const deleted = new Set(log.split("\0").map((file) => file.trim()));
  return new Set(absent.filter((file) => deleted.has(file)));
}

// Commits and branches that are on the main branch, as they are or replayed: same author date and title under another SHA.
async function landedRefs(cwd, main, refs) {
  const known = new Set();
  const landed = new Set();
  if (!refs.length) return { known, landed };
  const landedCommits = new Set((await git(cwd, ["log", main, `-${LANDED_COMMITS}`, "--format=%H%n%at %s"])).split("\n"));
  await Promise.all(refs.slice(0, MAX_REFS).map(async (ref) => {
    const names = ref.includes("/") ? [`refs/remotes/origin/${ref}`, `refs/heads/${ref}`] : [`${ref}^{commit}`];
    for (const name of names) {
      const [sha, title] = (await gitOrNull(cwd, ["log", "-1", "--format=%H%n%at %s", name, "--"]))?.split("\n") || [];
      if (!sha) continue;
      known.add(ref);
      if (landedCommits.has(sha) || landedCommits.has(title)) landed.add(ref);
      return;
    }
  }));
  return { known, landed };
}

/** For each text, what it says that is no longer so: [{ kind: "file" | "merged", name }]. Null when git cannot answer. */
export async function outdatedMentions(cwd, texts) {
  try {
    const main = await mainRef(cwd);
    if (!main) return null;
    const files = texts.map(filesIn);
    const refs = texts.map(refsIn);
    const [deleted, { known, landed }] = await Promise.all([
      deletedFiles(cwd, main, [...new Set(files.flat())]),
      landedRefs(cwd, main, [...new Set(refs.flat())]),
    ]);
    return texts.map((_text, index) => {
      const cited = refs[index].filter((ref) => known.has(ref));
      // One that has not landed is enough for "not merged" to hold.
      const merged = cited.every((ref) => landed.has(ref)) ? cited : [];
      return [...files[index].filter((file) => deleted.has(file)).map((name) => ({ kind: "file", name })), ...merged.map((name) => ({ kind: "merged", name }))];
    });
  } catch {
    return null;
  }
}
