// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Search, filters and groups of the archived agents.

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const fold = (text) => String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** @typedef {{ id: string, name: string, assistant: string, projectId?: string | null, description?: string, cwd?: string | null, archivedAt?: string }} Archive */
/** @typedef {{ id: string, name: string }} Project */

/** The project, when this person still has it. @param {Archive} archive @param {Map<string, Project>} projects */
export const projectOf = (archive, projects) => (archive.projectId ? projects.get(archive.projectId) || null : null);

/**
 * Every word must be found, whatever the field. Accents and case do not count.
 * @param {Archive[]} archives @param {{ query?: string, project?: string, engine?: string, projects: Map<string, Project>, engineLabel: (id: string) => string }} options
 * project: "" for all, "none" for the agents without one.
 */
export function findArchives(archives, { query = "", project = "", engine = "", projects, engineLabel }) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return archives.filter((archive) => {
    const own = projectOf(archive, projects);
    if (project && (own?.id || "none") !== project) return false;
    if (engine && archive.assistant !== engine) return false;
    if (!words.length) return true;
    const text = fold([archive.name, own?.name, engineLabel(archive.assistant), archive.description].filter(Boolean).join("\n"));
    return words.every((word) => text.includes(word));
  });
}

/**
 * Newest first in each group. By project: the one with the newest archive first, the agents without one last.
 * @param {Archive[]} archives @param {"project" | "date"} by @param {Map<string, Project>} projects @param {number} [nowMs]
 * @returns {{ id: string, project: Project | null, archives: Archive[] }[]}
 */
export function groupArchives(archives, by, projects, nowMs = Date.now()) {
  const sorted = [...archives].sort((a, b) => (b.archivedAt || "").localeCompare(a.archivedAt || ""));
  const today = new Date(nowMs).setHours(0, 0, 0, 0);
  const period = (archive) => {
    const at = Date.parse(archive.archivedAt || "") || 0;
    return at >= today ? "today" : at >= today - (WEEK_DAYS - 1) * DAY_MS ? "week" : "older";
  };
  const groups = new Map();
  for (const archive of sorted) {
    const project = by === "project" ? projectOf(archive, projects) : null;
    const id = by === "project" ? project?.id || "none" : period(archive);
    if (!groups.has(id)) groups.set(id, { id, project, archives: [] });
    groups.get(id).archives.push(archive);
  }
  const list = [...groups.values()];
  return by === "project" ? [...list.filter((group) => group.project), ...list.filter((group) => !group.project)] : list;
}

/** The first `limit` archives, their groups whole in number. @param {ReturnType<typeof groupArchives>} groups @param {(id: string) => boolean} isOpen @param {number} limit */
export function drawnGroups(groups, isOpen, limit) {
  let left = limit;
  let hidden = 0;
  const drawn = groups.map((group) => {
    if (!isOpen(group.id)) return { ...group, rows: [] };
    const rows = group.archives.slice(0, left);
    left -= rows.length;
    hidden += group.archives.length - rows.length;
    return { ...group, rows };
  });
  return { drawn, hidden };
}
