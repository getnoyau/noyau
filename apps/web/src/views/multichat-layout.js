// SPDX-License-Identifier: AGPL-3.0-only
// Multichat grid: presets and slot bookkeeping, kept free of React for unit tests.
// Rows × columns.
export const MULTICHAT_LAYOUTS = { "1x2": [1, 2], "1x3": [1, 3], "2x2": [2, 2], "2x3": [2, 3], "3x2": [3, 2], "3x3": [3, 3] };
export const DEFAULT_LAYOUT = "2x2";

export function slotCount(layout) {
  const [rows, cols] = MULTICHAT_LAYOUTS[layout] || MULTICHAT_LAYOUTS[DEFAULT_LAYOUT];
  return rows * cols;
}

// Keeps the agents already placed when the grid shrinks or grows, dropping the ones that no longer exist.
export function fitSlots(slots, layout, knownIds) {
  const count = slotCount(layout);
  const kept = (slots || []).map((id) => (id && knownIds.has(id) ? id : null));
  const placed = kept.filter(Boolean);
  const next = kept.slice(0, count);
  // Agents pushed out of a smaller grid take the remaining empty slots first.
  for (const id of placed.filter((item) => !next.includes(item))) {
    const free = next.indexOf(null);
    if (free < 0) break;
    next[free] = id;
  }
  while (next.length < count) next.push(null);
  return next;
}

export function placeAgent(slots, id, index = null) {
  const next = slots.map((item) => (item === id ? null : item));
  const target = index ?? next.indexOf(null);
  if (target < 0 || target >= next.length) return slots;
  next[target] = id;
  return next;
}
