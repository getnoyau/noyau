// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What the dry run reads from the running server: the agents of a project, what they change, and the room left.
import os from "node:os";
import path from "node:path";
import { projectExecFile } from "../project-exec.js";
import { sessionToolCalls } from "../tool-activity.js";
import { filesWritten, placesOfFiles } from "./places.js";
import { roomForOneMore } from "./room.js";
import { AgentCountTrial } from "./trial.js";

const GIT_TIMEOUT_MS = 10_000;
// What an agent changed within this time is what it works on, or still knows.
const RECENT_MS = 3 * 60 * 60_000;
const LARGEST_AGENT_FRESH_MS = 10 * 60_000;
const COMMIT = /\bgit\b[^|;&\n]*\bcommit\b/;

/** @param {any} deps */
export function createAgentCountTrial({ file, agentCommunication, heavyReads, hostQuotas, memoryGuard, projects, sessionVisible, sessionWritable, store, systemResources, transcriptFile }) {
  const rootOf = (/** @type {string} */ projectId) => projects.get(projectId)?.rootPath || null;

  /** @param {string} root @returns {Promise<string[]>} the project's folder and its worktrees */
  const rootsOf = async (root) => {
    const listed = await projectExecFile("git", ["-C", root, "worktree", "list", "--porcelain"], { timeout: GIT_TIMEOUT_MS }).catch(() => null);
    const worktrees = String(listed?.stdout || "").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice("worktree ".length));
    return [...new Set([root, ...worktrees])];
  };

  /** @param {string} id @param {number} sinceMs @param {Promise<string[]>} [knownRoots] */
  const workOf = async (id, sinceMs, knownRoots) => {
    const entry = store.get(id);
    const root = entry && rootOf(entry.projectId);
    if (!root) return { places: [], hasCommitted: false };
    const calls = (await sessionToolCalls(entry, transcriptFile)).filter((call) => (call.at || 0) >= sinceMs);
    const roots = calls.length ? await (knownRoots || rootsOf(root)) : [root];
    const edited = calls.flatMap((call) => (call.diffs || []).map((/** @type {{ path: string }} */ diff) => diff.path)).filter(Boolean);
    const files = [...edited, ...(await filesWritten(roots, calls.map((call) => call.command || ""))).map((name) => path.join(root, name))];
    return { places: await placesOfFiles({ root, roots, cwd: entry.cwd || root, files }), hasCommitted: calls.some((call) => COMMIT.test(call.command || "")) };
  };

  return new AgentCountTrial({
    file, rootOf, workOf,
    turnEndedAt: (id) => Date.parse(store.get(id)?.lastClaudeTurnCompletedAt || "") || 0,
    agentsOf: async (projectId, profileId) => {
      const root = rootOf(projectId);
      const roots = root ? rootsOf(root) : Promise.resolve([]);
      const creators = new Set(Object.values(store.all()).map((entry) => entry?.creatorId).filter(Boolean));
      // Every agent of the project, those the author cannot see included: they use the same files and the same computer.
      const listed = (await agentCommunication.list()).filter((/** @type {any} */ agent) => agent.projectId === projectId && agent.assistant !== "shell");
      return Promise.all(listed.map(async (/** @type {any} */ agent) => ({
        id: agent.sessionId, name: agent.name, engine: agent.assistant, isWorking: agent.status === "working",
        isVisible: !profileId || sessionVisible(profileId, agent.sessionId), isWritable: !profileId || sessionWritable(profileId, agent.sessionId),
        isLead: creators.has(agent.sessionId), places: (await workOf(agent.sessionId, Date.now() - RECENT_MS, roots)).places,
      })));
    },
    roomFor: async (engine, profileId, workingOnEngine) => {
      const [memory, snapshot] = await Promise.all([
        memoryGuard.level(),
        heavyReads.get("agent-count-largest", () => systemResources.read(), { fresh: LARGEST_AGENT_FRESH_MS, maxStale: 2 * LARGEST_AGENT_FRESH_MS }).catch(() => null),
      ]);
      const largestAgentMb = Math.max(0, ...(snapshot?.agents || []).filter((/** @type {any} */ agent) => agent.kind === "session").map((/** @type {any} */ agent) => agent.rssMb + agent.detachedMb));
      return roomForOneMore({ memory, thresholds: memoryGuard.thresholds, largestAgentMb, loadAvg: os.loadavg()[1], cores: os.cpus().length || 1, quotas: hostQuotas(profileId), engine, workingOnEngine });
    },
  });
}
