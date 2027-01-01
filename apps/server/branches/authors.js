// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Which agent a branch belongs to. Git cannot tell: every agent commits under its person's name, and most start in the
// project's own folder. What they ran can. In doubt nobody is named, and nobody is warned.
import path from "node:path";

/** @typedef {{ id: string, cwd: string, worktreeBranch?: string | null }} Agent */
/** @typedef {{ kind?: string, command?: string, output?: string, at?: number | null }} Call */

const SENDS = /\bgit\b.*\s(?:push|commit)\b/;
const PUSHES = /\bgit\b.*\spush\b/;
const OPENS = /\bgit\b.*\s(?:switch|checkout|branch|worktree\s+add)\b/;
// A branch taken away is not work on it: an integrator removes those of everybody.
const REMOVES = /\s(?:--delete|-d|-D|:\S+)(?:\s|$)/;
const SHORT_SHA = 7;

const escaped = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** How sure one command is: 3 git itself said so, 2 it sent the branch, 1 it made or opened it, 0 nothing. @param {Call} call @param {{ branch: string, sha: string, folder?: string }} target */
function strength(call, { branch, sha, folder }) {
  if (call.kind !== "command" || !call.command) return 0;
  const steps = call.command.split(/[\n;&|]+/);
  const isSending = steps.some((step) => SENDS.test(step));
  // "[feat/x 1a2b3c4] subject" after a commit, "1a2b3c4..5d6e7f8  feat/x -> feat/x" after a push.
  const [name, short] = [escaped(branch), `${sha.slice(0, SHORT_SHA)}[0-9a-f]*`];
  if (isSending && new RegExp(`\\[${name} (?:\\([^)]*\\) )?${short}\\]|\\.\\.${short}\\s+\\S+ -> ${name}(?:\\s|$)`).test(call.output || "")) return 3;
  // Neither "feat/x-2" nor "origin/feat/x", which others read and start from.
  const named = new RegExp(`(?<![\\w./-])(?:[\\w./-]+:)?(?:refs/heads/)?${name}(?![\\w/-]|\\.\\w)`);
  const isNamed = (/** @type {RegExp} */ verb) => steps.some((step) => verb.test(step) && !REMOVES.test(step) && named.test(step));
  if (isNamed(PUSHES)) return 2;
  if (isSending && folder && new RegExp(`${escaped(path.basename(folder))}(?![\\w-])`).test(call.command)) return 2;
  return isNamed(OPENS) ? 1 : 0;
}

/**
 * @param {{ branch: string, sha: string }} tip @param {{ agents: Agent[], folders: { branch: string, path: string }[], root: string, callsOf: (agent: Agent) => Promise<Call[]>, sinceMs: number }} context
 * root: the project's own folder, where any agent may be. sinceMs: older commands belong to an older state of the branch.
 * @returns {Promise<string | null>}
 */
export async function branchAuthor({ branch, sha }, { agents, folders, root, callsOf, sinceMs }) {
  const only = (/** @type {Agent[]} */ found) => (found.length === 1 ? found[0].id : null);
  const given = agents.filter((agent) => agent.worktreeBranch === branch);
  if (given.length) return only(given);
  const folder = folders.find((item) => item.branch === branch && path.resolve(item.path) !== path.resolve(root))?.path;
  const inside = folder ? agents.filter((agent) => `${path.resolve(agent.cwd)}/`.startsWith(`${path.resolve(folder)}/`)) : [];
  if (inside.length) return only(inside);
  const scores = await Promise.all(agents.map(async (agent) => {
    const calls = (await callsOf(agent)).filter((call) => !call.at || call.at >= sinceMs);
    return { agent, score: Math.max(0, ...calls.map((call) => strength(call, { branch, sha, folder }))) };
  }));
  const best = Math.max(0, ...scores.map((item) => item.score));
  return best ? only(scores.filter((item) => item.score === best).map((item) => item.agent)) : null;
}
