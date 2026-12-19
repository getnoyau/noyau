// SPDX-License-Identifier: AGPL-3.0-only
import { tr, LOCALE } from "../../i18n.js";
import { profileCacheKey } from "../../app/profile.js";
import { cachedAt, viewCache } from "../../app/view-cache.js";

export const ROOT_FOLDER = "root";
export const TODO_RENDER_STEP = 60;

export const DEFAULT_COLUMNS = [
  { id: "todo", name: tr("common.do"), kind: "todo" },
  { id: "review", name: tr("common.reviewTest"), kind: "review" },
  { id: "done", name: tr("common.done"), kind: "done" },
];

const PRIORITY_ORDER = { high: 1, medium: 2, low: 3 };
const CALENDAR_PROJECT_COLORS = ["#38bdf8", "#34d399", "#a78bfa", "#f59e0b", "#ec4899", "#6366f1", "#14b8a6", "#f97316"];

// Offline edit: write immediately (no 15 s debounce) without advancing the last-sync timestamp.
export function storeLocalView(key, value) {
  const scopedKey = profileCacheKey(key);
  viewCache.set(scopedKey, value);
  try { localStorage.setItem(`noyau-cache-${scopedKey}`, JSON.stringify({ value, at: cachedAt(key) || null })); } catch { /* optional storage */ }
}

export function localIsoDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function shiftIsoDate(days, from = new Date()) {
  const date = new Date(from);
  date.setDate(date.getDate() + days);
  return localIsoDate(date);
}

export function todoDueLabel(value) {
  if (!value) return tr("todos.noDueDate");
  const today = localIsoDate();
  if (value === today) return tr("todos.todayCurlyApostrophe");
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (value === localIsoDate(tomorrow)) return tr("todos.tomorrow");
  if (value < today) return tr("todos.overdue", value.split("-").reverse().join("/"));
  return tr("todos.due", value.split("-").reverse().join("/"));
}

export function completedLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return tr("todos.done2", date.toLocaleDateString(LOCALE), date.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }));
}

// Counters only reflect remaining work: a finished task no longer counts.
export const isTodoDone = (todo) => todo.status === "done" || Boolean(todo.completed);
export const countOpenTodos = (list) => list.reduce((total, todo) => total + (isTodoDone(todo) ? 0 : 1), 0);
export const statusOf = (todo) => todo.status || (todo.completed ? "done" : "todo");

// Board view: most recent activity rises to the top of its column.
export const byActivity = (a, b) => String(b.activityAt || "").localeCompare(String(a.activityAt || ""));

export function byPriority(a, b) {
  const priorityA = PRIORITY_ORDER[a.priority] || 4;
  const priorityB = PRIORITY_ORDER[b.priority] || 4;
  if (priorityA !== priorityB) return priorityA - priorityB;
  return byActivity(a, b);
}

export function byDueDate(a, b) {
  if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
  if (a.dueDate) return -1;
  if (b.dueDate) return 1;
  return byActivity(a, b);
}

export function sortTodoList(list, sortMode) {
  if (sortMode === "priority") return [...list].sort(byPriority);
  if (sortMode === "dueDate") return [...list].sort(byDueDate);
  return [...list].sort(byActivity);
}

function colorIndex(label) {
  let hash = 0;
  for (let index = 0; index < label.length; index += 1) hash = (hash << 5) - hash + label.charCodeAt(index);
  return Math.abs(hash) % CALENDAR_PROJECT_COLORS.length;
}

const projectColorCache = new WeakMap();
// Two projects share a colour only once the palette is used up. Sorted by id, so reordering projects changes nothing.
function calendarProjectColors(projects) {
  if (!projects?.length) return new Map();
  if (projectColorCache.has(projects)) return projectColorCache.get(projects);
  const size = CALENDAR_PROJECT_COLORS.length;
  const used = new Set();
  const colors = new Map();
  for (const project of [...projects].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    const first = colorIndex(project.name || project.id || "");
    let index = first;
    for (let offset = 0; offset < size && used.has(index); offset += 1) index = (first + offset) % size;
    used.add(index);
    if (used.size === size) used.clear();
    colors.set(project.id, CALENDAR_PROJECT_COLORS[index]);
  }
  projectColorCache.set(projects, colors);
  return colors;
}

export function getCalendarProjectColor(projectOrId, projects = []) {
  if (!projectOrId) return "#64748b";
  const project = typeof projectOrId === "object" ? projectOrId : (projects || []).find((item) => item.id === projectOrId);
  const label = project?.name || project?.id || (typeof projectOrId === "string" ? projectOrId : "");
  if (!label) return "#64748b";
  return calendarProjectColors(projects).get(project?.id) || CALENDAR_PROJECT_COLORS[colorIndex(label)];
}

export function resolveCalendarTodoProject(todo, folders = [], projects = []) {
  if (todo?.projectId) {
    return (projects || []).find((item) => item.id === todo.projectId) || { id: todo.projectId, name: tr("common.project") };
  }
  if (todo?.folderId) {
    const folder = (folders || []).find((item) => item.id === todo.folderId);
    if (folder?.projectId) {
      return (projects || []).find((item) => item.id === folder.projectId) || { id: folder.projectId, name: folder.name || tr("common.project") };
    }
  }
  return null;
}

// Flat folder tree with children placed right after their parent for <select> menus.
export function buildHierarchicalFolders(folders) {
  const rootFolders = folders.filter((folder) => !folder.parentId && folder.id !== ROOT_FOLDER);
  const result = [];
  for (const parent of rootFolders) {
    result.push(parent);
    result.push(...folders.filter((folder) => folder.parentId === parent.id));
  }
  const handled = new Set(result.map((folder) => folder.id));
  for (const folder of folders) {
    if (!handled.has(folder.id) && folder.id !== ROOT_FOLDER) result.push(folder);
  }
  const root = folders.find((folder) => folder.id === ROOT_FOLDER);
  if (root) result.push(root);
  return result;
}

// Projects come first, standalone folders follow, and unfiled tasks close the list.
export function buildFolderSections(folders, todos) {
  const rank = (folder) => (folder.projectId ? 0 : folder.id === ROOT_FOLDER ? 2 : 1);
  const rootFolders = folders.filter((folder) => !folder.parentId);
  return [...rootFolders]
    .sort((a, b) => rank(a) - rank(b))
    .map((folder) => {
      const subFolderIds = new Set();
      const collectDescendants = (parentId) => {
        for (const candidate of folders) {
          if (candidate.parentId === parentId && !subFolderIds.has(candidate.id)) {
            subFolderIds.add(candidate.id);
            collectDescendants(candidate.id);
          }
        }
      };
      collectDescendants(folder.id);
      const subFolders = folders.filter((item) => subFolderIds.has(item.id));
      const folderIds = new Set([folder.id, ...subFolderIds]);
      const items = todos.filter((todo) => (
        folderIds.has(todo.folderId || ROOT_FOLDER)
        || (folder.projectId && todo.projectId === folder.projectId)
      ));
      return { folder, subFolders, items };
    })
    .filter((section) => section.folder.id !== ROOT_FOLDER || section.items.length);
}
