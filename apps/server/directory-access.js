// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { canonicalPath, insidePath } from "./real-path.js";

// Working directory of a member's agent: only projects it may change, its own agents' folders and its scratch dir.
// Every path is resolved at check time, so a symlink planted in an allowed folder cannot point the agent elsewhere.
export function createDirectoryAllowed({ isAdmin, allProjects, projectRootOf, projectWritable, allSessions, dataDir, scratchOwner, workspaceRoot }) {
  return function directoryAllowed(profileId, directory) {
    if (!directory || isAdmin(profileId)) return true;
    const target = canonicalPath(directory);
    const real = (base) => canonicalPath(base);
    const inside = (base) => Boolean(base) && insidePath(target, real(base));
    const contains = (base) => Boolean(base) && real(base).startsWith(target + path.sep);
    // A folder that touches another account's project (inside or above) is refused, even if it is also in an allowed project.
    const broad = (base) => insidePath(real(workspaceRoot), real(base));
    // The data folder may sit inside the Noyau repository: a member's own scratch space stays theirs all the same.
    const ownScratch = inside(path.join(dataDir, "scratch", scratchOwner(profileId)));
    for (const [id, project] of Object.entries(allProjects())) {
      const base = projectRootOf(project);
      if (!base || broad(base) || projectWritable(profileId, id)) continue;
      if ((inside(base) && !ownScratch) || contains(base)) return false;
    }
    if (ownScratch) return true;
    for (const [id, project] of Object.entries(allProjects())) {
      if (projectWritable(profileId, id) && inside(projectRootOf(project))) return true;
    }
    return Object.values(allSessions()).some((session) => session.profileId === profileId && session.cwd && inside(session.cwd));
  };
}
