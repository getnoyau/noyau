// SPDX-License-Identifier: AGPL-3.0-only
// Whether a reported commit reached the remote default branch, as last fetched.
const DAY_S = 24 * 3600;

// The lines a commit changes, without their place in the file: a replay moves them.
async function changedLines(git, commit) {
  const patch = await git(["show", "-U0", "--binary", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv", "--format=", commit]);
  return patch === null ? null : patch.split("\n").filter((line) => !/^(@@|index )/.test(line)).join("\n");
}

/**
 * A merge queue, a rebase or a cherry-pick puts the work on the branch under another SHA, but keeps its author, author date and subject.
 * An amend keeps them too, so the changed lines must also be the same. Anything unknown (commit or branch not here) is "not landed".
 * @param {(args: string[]) => Promise<string | null>} git Runs git in the repository; null when the command fails.
 * @param {string} commit
 */
export async function commitLanded(git, commit) {
  const base = (await git(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]))?.trim() || "origin/main";
  if ((await git(["merge-base", "--is-ancestor", commit, base])) !== null) return true;
  const identity = (await git(["show", "-s", "--format=%at%x09%ae%x09%s", `${commit}^{commit}`]))?.trim();
  if (!identity) return false;
  // A replay is committed after the original was written; a day covers machines whose clocks differ.
  const since = Number(identity.split("\t")[0]) - DAY_S;
  const log = await git(["log", "--no-merges", `--since=@${since}`, "--format=%H%x09%at%x09%ae%x09%s", base]);
  const replays = (log || "").split("\n").map((line) => line.trim()).filter((line) => line.slice(line.indexOf("\t") + 1) === identity).map((line) => line.split("\t")[0]);
  if (!replays.length) return false;
  const lines = await changedLines(git, commit);
  if (lines === null) return false;
  for (const replay of replays) if (await changedLines(git, replay) === lines) return true;
  return false;
}
