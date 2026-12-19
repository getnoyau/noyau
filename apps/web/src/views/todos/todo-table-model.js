// SPDX-License-Identifier: AGPL-3.0-only
// Pure rules of the task table: which rows a tab shows, search, sort, pages and range selection.
import { isTodoDone, statusOf } from "./todo-helpers.js";

export const OPEN_TAB = "open";
export const PAGE_SIZE = 25;
export const DEFAULT_SORT = { key: "updated", direction: "desc" };
// Direction of the first click on a header: the useful end first (high priority, most recent, next due).
export const FIRST_DIRECTION = { task: "asc", status: "asc", priority: "desc", due: "asc", updated: "desc" };

const PRIORITY_RANK = { high: 3, medium: 2, low: 1 };
const MAX_PAGE_BUTTONS = 7;

export const updatedAt = (todo) => todo.activityAt || todo.updatedAt || todo.createdAt || "";

// A task whose column disappeared falls back visually into "To do".
export function columnIdOf(todo, columns) {
  if (isTodoDone(todo)) return "done";
  const status = statusOf(todo);
  return columns.some((column) => column.id === status) ? status : "todo";
}

export function filterByTab(items, tab, columns) {
  if (tab === OPEN_TAB) return items.filter((todo) => !isTodoDone(todo));
  return items.filter((todo) => columnIdOf(todo, columns) === tab);
}

const fold = (value) => String(value || "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

// Every word must be found somewhere: "atl pay" matches ATL-12 "Apple Pay".
export function searchTodos(items, query, extraText = () => "") {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((todo) => {
    const haystack = fold([todo.text, todo.key, todo.branch, todo.sessionName, extraText(todo)].filter(Boolean).join(" "));
    return words.every((word) => haystack.includes(word));
  });
}

const COMPARATORS = {
  task: (a, b) => String(a.text || "").localeCompare(String(b.text || ""), undefined, { numeric: true, sensitivity: "base" }),
  priority: (a, b) => (PRIORITY_RANK[a.priority] || PRIORITY_RANK.medium) - (PRIORITY_RANK[b.priority] || PRIORITY_RANK.medium),
  due: (a, b) => a.dueDate.localeCompare(b.dueDate),
  updated: (a, b) => updatedAt(a).localeCompare(updatedAt(b)),
};

export function sortTodos(items, { key, direction }, columns) {
  const sign = direction === "desc" ? -1 : 1;
  const rank = new Map(columns.map((column, index) => [column.id, index]));
  const compare = key === "status" ? (a, b) => rank.get(columnIdOf(a, columns)) - rank.get(columnIdOf(b, columns)) : COMPARATORS[key];
  return [...items].sort((a, b) => {
    // No due date: always last, whichever way dates are sorted.
    if (key === "due" && !(a.dueDate && b.dueDate)) return Boolean(b.dueDate) - Boolean(a.dueDate) || COMPARATORS.updated(b, a);
    return sign * compare(a, b) || COMPARATORS.updated(b, a);
  });
}

export const nextSort = (sort, key) => (
  sort.key === key ? { key, direction: sort.direction === "asc" ? "desc" : "asc" } : { key, direction: FIRST_DIRECTION[key] }
);

// Page buttons, null for a gap: 1 … 4 5 6 … 12.
export function pageButtons(page, pageCount) {
  if (pageCount <= MAX_PAGE_BUTTONS) return Array.from({ length: pageCount }, (_, index) => index);
  const last = pageCount - 1;
  const start = Math.max(1, Math.min(page - 1, last - 4));
  const end = Math.min(last - 1, Math.max(page + 1, 4));
  const middle = Array.from({ length: end - start + 1 }, (_, index) => start + index);
  return [0, ...(start > 1 ? [null] : []), ...middle, ...(end < last - 1 ? [null] : []), last];
}

// Shift + click selects or clears every row between the last one clicked and this one.
export function toggleSelection(selected, ids, id, { anchor = null, range = false } = {}) {
  const next = new Set(selected);
  const isOn = !selected.has(id);
  const from = range ? ids.indexOf(anchor) : -1;
  const to = ids.indexOf(id);
  const touched = from >= 0 && to >= 0 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
  for (const item of touched) { if (isOn) next.add(item); else next.delete(item); }
  return next;
}
