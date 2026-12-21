// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";

// Finds a module by full id, by manifest id (live ids are "<project>--<manifest id>") or by name, trying
// each in that order. Several matches at the first level that matches: the caller's project decides
// (its own project, or the module whose working directory holds the cwd); otherwise it is ambiguous.
export function findModule(modules, name, { projectId = null, cwd = null } = {}) {
  const wanted = String(name ?? "").toLowerCase();
  if (!wanted) return null;
  const levels = [
    (module) => module.id === name,
    (module) => module.id.toLowerCase().endsWith(`--${wanted}`),
    (module) => module.name.toLowerCase() === wanted,
  ];
  for (const matches of levels) {
    const found = modules.filter(matches);
    if (found.length <= 1) { if (found.length) return found[0]; continue; }
    const here = cwd ? path.resolve(cwd) : null;
    const own = found.filter((module) => (projectId && module.projectId === projectId)
      || (here && typeof module.workingDirectory === "string" && path.isAbsolute(module.workingDirectory) && (here === module.workingDirectory || here.startsWith(`${module.workingDirectory}${path.sep}`))));
    if (own.length === 1) return own[0];
    throw new Error(`Several modules match '${name}': use the full id (${(own.length ? own : found).map((module) => module.id).join(", ")}).`);
  }
  return null;
}
