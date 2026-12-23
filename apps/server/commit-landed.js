// SPDX-License-Identifier: AGPL-3.0-only
// Whether a reported commit reached the remote default branch, as last fetched.
const DAY_S = 24 * 3600;

/**
 * A merge queue, a rebase or a cherry-pick puts the work on the branch under another SHA, but keeps its author, author date and subject:
 * the same three on the branch are the same commit. Anything unknown (commit or branch not here) is "not landed".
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
  const log = await git(["log", "--no-merges", `--since=@${since}`, "--format=%at%x09%ae%x09%s", base]);
  return Boolean(log?.split("\n").some((line) => line.trim() === identity));
}
