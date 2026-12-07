// SPDX-License-Identifier: AGPL-3.0-only
// Multichat grid: presets and slot bookkeeping, kept free of React for unit tests.
// A slot holds null, an agent ({ kind: "agent", id }) or a module ({ kind: "notes" | "calendar" | ..., ...context }).
// Rows × columns.
export const MULTICHAT_LAYOUTS = { "1x2": [1, 2], "1x3": [1, 3], "2x2": [2, 2], "2x3": [2, 3], "3x2": [3, 2], "3x3": [3, 3] };
export const DEFAULT_LAYOUT = "2x2";
export const MODULE_KINDS = ["notes", "calendar", "board", "files", "browser", "terminal", "plugin"];

export function slotCount(layout) {
  const [rows, cols] = MULTICHAT_LAYOUTS[layout] || MULTICHAT_LAYOUTS[DEFAULT_LAYOUT];
  return rows * cols;
}

// Saved layouts from before modules stored bare agent ids.
export function normalizeItem(item) {
  if (typeof item === "string" && item) return { kind: "agent", id: item };
  if (!item || typeof item !== "object") return null;
  if (item.kind === "agent") return typeof item.id === "string" && item.id ? { kind: "agent", id: item.id } : null;
  if (!MODULE_KINDS.includes(item.kind)) return null;
  if (item.kind === "plugin" && typeof item.view !== "string") return null;
  return { ...item };
}

// Modules that open on a picker: until bound, two of them may wait side by side.
const BOUND_KINDS = ["notes", "files", "browser", "terminal"];

// Identity of a slot's content: an agent or a module bound to the same context appears once in the grid.
export function itemKey(item) {
  if (!item) return "";
  const context = item.id || item.view || item.projectId || item.sessionId || item.noteId || "";
  if (!context && BOUND_KINDS.includes(item.kind)) return "";
  return `${item.kind}:${context}`;
}

// An item is still valid when the agent (or the agent a module is bound to) exists.
function alive(item, knownIds) {
  if (!item) return false;
  if (item.kind === "agent") return knownIds.has(item.id);
  return true;
}

// Keeps the content already placed when the grid shrinks or grows, dropping agents that no longer exist.
export function fitSlots(slots, layout, knownIds) {
  const count = slotCount(layout);
  const kept = (slots || []).map((raw) => { const item = normalizeItem(raw); return alive(item, knownIds) ? item : null; });
  const placed = kept.filter(Boolean);
  const next = kept.slice(0, count);
  // Content pushed out of a smaller grid takes the remaining empty slots first.
  for (const item of placed.filter((entry) => !next.includes(entry))) {
    const free = next.indexOf(null);
    if (free < 0) break;
    next[free] = item;
  }
  while (next.length < count) next.push(null);
  return next;
}

// Places an item in a slot (the first free one by default); the same item elsewhere in the grid moves.
export function placeItem(slots, raw, index = null) {
  const item = normalizeItem(raw);
  if (!item) return slots;
  const key = itemKey(item);
  const next = key ? slots.map((entry) => (entry && itemKey(entry) === key ? null : entry)) : [...slots];
  const target = index ?? next.indexOf(null);
  if (target < 0 || target >= next.length) return slots;
  next[target] = item;
  return next;
}

export const placeAgent = (slots, id, index = null) => placeItem(slots, { kind: "agent", id }, index);

// Updates the context of the module in one slot (note opened, project or agent picked).
export function updateSlot(slots, index, changes) {
  return slots.map((entry, i) => (i === index && entry ? { ...entry, ...changes } : entry));
}
