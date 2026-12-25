// SPDX-License-Identifier: AGPL-3.0-only
// Whether the commit and files a fact cites still exist in the project's folder. One git process for all, remembered ten minutes.
import fs from "node:fs/promises";
import path from "node:path";
import { projectExecFile } from "../project-exec.js";

const KEEP_MS = 10 * 60_000;
const GIT_TIMEOUT_MS = 2000;
const MAX_KEPT = 1000;

// Commits git does not know; null when git cannot answer, so nothing is held against a fact.
async function unknownCommits(cwd, commits) {
  try {
    const { stdout } = await projectExecFile("git", ["-C", cwd, "rev-list", "--no-walk", "--ignore-missing", ...commits], { timeout: GIT_TIMEOUT_MS });
    const found = stdout.split("\n").filter(Boolean);
    return new Set(commits.filter((commit) => !found.some((full) => full.startsWith(commit))));
  } catch {
    return null;
  }
}

export function createEvidenceCheck({ folderOf, now = () => Date.now() }) {
  const known = new Map();
  return async (projectId, facts) => {
    const cwd = folderOf(projectId);
    if (!cwd || !facts.length) return new Set();
    const keyOf = (fact) => `${projectId}|${fact.id}|${fact.source.commit || ""}|${(fact.source.files || []).join("|")}`;
    const due = facts.filter((fact) => !(now() - (known.get(keyOf(fact))?.at ?? -Infinity) < KEEP_MS));
    if (due.length && await fs.access(cwd).then(() => true, () => false)) {
      const commits = [...new Set(due.map((fact) => fact.source.commit).filter(Boolean))];
      const unknown = commits.length ? await unknownCommits(cwd, commits) : null;
      await Promise.all(due.map(async (fact) => {
        const files = await Promise.all((fact.source.files || []).map((file) => fs.access(path.join(cwd, file)).then(() => true, () => false)));
        known.set(keyOf(fact), { at: now(), isMissing: Boolean(unknown?.has(fact.source.commit)) || files.includes(false) });
      }));
      while (known.size > MAX_KEPT) known.delete(known.keys().next().value);
    }
    return new Set(facts.filter((fact) => known.get(keyOf(fact))?.isMissing).map((fact) => fact.id));
  };
}
