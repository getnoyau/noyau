// SPDX-License-Identifier: AGPL-3.0-only
// Phone tab bar: Accueil, Agents and Espace are fixed; one Espace tile can be pinned between Agents and Espace (4 pills max).
export const PIN_KEY = "noyau:mobile-pin";
export const MAX_PINS = 1;

// limit, fallback (nothing saved) and keepEmpty (an emptied list is a choice) are for the desktop sidebar.
export function readPins(storage = globalThis.localStorage, key = PIN_KEY, { limit = MAX_PINS, fallback = [] } = {}) {
  try {
    const value = JSON.parse(storage?.getItem(key) || "null");
    return Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === "string" && id.length > 0 && id.length < 80))].slice(0, limit) : fallback;
  } catch {
    return fallback;
  }
}

export function writePins(pins, storage = globalThis.localStorage, key = PIN_KEY, { limit = MAX_PINS, keepEmpty = false } = {}) {
  try {
    if (pins?.length || (pins && keepEmpty)) storage?.setItem(key, JSON.stringify(pins.slice(0, limit)));
    else storage?.removeItem(key);
  } catch { /* storage full or refused: the pin lasts for this session */ }
}

// Pinning a new tile replaces the oldest one once the bar is full; pinning a pinned tile unpins it.
export function togglePin(pins, id, limit = MAX_PINS) {
  if (pins.includes(id)) return pins.filter((other) => other !== id);
  return [...pins, id].slice(-limit);
}

// Only tiles still offered (module enabled, admin, plugin installed) reach the bar.
export function visiblePins(pins, tiles) {
  const ids = new Set(tiles.map((tile) => tile.id));
  return pins.filter((id) => ids.has(id));
}

// Highest share of any quota window already used, across engines and accounts; null without a reading.
export function peakQuotaUsed(quotas) {
  let lowest = null;
  const seen = new Set();
  const walk = (value, depth) => {
    if (!value || typeof value !== "object" || depth > 5 || seen.has(value)) return;
    seen.add(value);
    if (Number.isFinite(value.remainingPercent)) lowest = lowest == null ? value.remainingPercent : Math.min(lowest, value.remainingPercent);
    for (const child of Array.isArray(value) ? value : Object.values(value)) walk(child, depth + 1);
  };
  walk(quotas, 0);
  return lowest == null ? null : Math.round(Math.max(0, Math.min(100, 100 - lowest)));
}

// Tiles matching a search, accent- and case-insensitive.
export function filterTiles(tiles, query) {
  const fold = (text) => String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const needle = fold(query);
  if (!needle) return tiles;
  return tiles.filter((tile) => fold(tile.label).includes(needle) || (tile.keywords || []).some((word) => fold(word).includes(needle)));
}

// Tiles that depend on late data (admin rights, plugins, projects), remembered per profile so Espace shows its final grid at once.
export const LATE_TILES_KEY = "noyau:space-late-tiles";
export const LATE_TILES = ["files", "plugins", "admin"];

export function readLateTiles(storage = globalThis.localStorage, key = LATE_TILES_KEY) {
  try {
    const value = JSON.parse(storage?.getItem(key) || "[]");
    return Array.isArray(value) ? value.filter((id) => LATE_TILES.includes(id)) : [];
  } catch {
    return [];
  }
}

export function writeLateTiles(ids, storage = globalThis.localStorage, key = LATE_TILES_KEY) {
  try { storage?.setItem(key, JSON.stringify(ids.filter((id) => LATE_TILES.includes(id)))); } catch { /* storage refused: the grid may settle once */ }
}
