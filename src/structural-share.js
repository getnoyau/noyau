// SPDX-License-Identifier: AGPL-3.0-only
// Keeps the previous object wherever a poll returned the same data, so React skips unchanged subtrees.
export function shareStructure(previous, next) {
  if (Object.is(previous, next)) return previous;
  if (!previous || !next || typeof previous !== "object" || typeof next !== "object") return next;
  if (Array.isArray(previous) !== Array.isArray(next)) return next;
  if (Array.isArray(next)) {
    const byId = new Map();
    for (const item of previous) if (item && typeof item === "object" && item.id != null) byId.set(item.id, item);
    let same = previous.length === next.length;
    const result = next.map((item, index) => {
      const base = item && typeof item === "object" && item.id != null && byId.has(item.id) ? byId.get(item.id) : previous[index];
      const shared = shareStructure(base, item);
      if (shared !== previous[index]) same = false;
      return shared;
    });
    return same ? previous : result;
  }
  if (Object.getPrototypeOf(next) !== Object.prototype || Object.getPrototypeOf(previous) !== Object.prototype) return next;
  const keys = Object.keys(next);
  let same = keys.length === Object.keys(previous).length;
  const result = {};
  for (const key of keys) {
    const shared = Object.prototype.hasOwnProperty.call(previous, key) ? shareStructure(previous[key], next[key]) : next[key];
    if (shared !== previous[key]) same = false;
    result[key] = shared;
  }
  return same ? previous : result;
}
