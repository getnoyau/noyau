// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";
import { readPins, togglePin, visiblePins, writePins } from "../mobile/nav-pins.js";

// Views kept in the desktop sidebar, per profile, on this device. null: nothing chosen yet.
export const DEFAULT_FAVORITES = ["dashboard", "projects", "todos"];
// Reached by search and by Edit; listed under More only while open or waiting.
const QUIET_VIEWS = ["multichat", "plans", "shared"];
const SAVED = { limit: 60, fallback: null, keepEmpty: true };

/** A saved view that is not offered now (right removed, plugin off) stays in `pins` and comes back with it. */
export function splitViews(items, { pins, hidden, view }) {
  const chosen = pins ?? items.map((item) => item.id).filter((id) => DEFAULT_FAVORITES.includes(id) && !hidden.includes(id));
  const favorites = visiblePins(chosen, items).map((id) => items.find((item) => item.id === id));
  const others = items.filter((item) => !favorites.includes(item));
  const more = others.filter((item) => !hidden.includes(item.id) && (!QUIET_VIEWS.includes(item.id) || item.badge || item.id === view));
  return { chosen, favorites, others, more };
}

/** Puts `id` in the place of `overId`; saved views that are not on screen keep theirs. */
export function takePlace(ids, id, overId) {
  const from = ids.indexOf(id);
  const to = ids.indexOf(overId);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = ids.filter((other) => other !== id);
  next.splice(to, 0, id);
  return next;
}

export const toggleFavorite = (chosen, id) => togglePin(chosen, id, SAVED.limit);

export function useSidebarFavorites(key) {
  const [pins, setPins] = useState(() => readPins(undefined, key, SAVED));
  useEffect(() => {
    setPins(readPins(undefined, key, SAVED));
    const sync = (event) => { if (event.key === key) setPins(readPins(undefined, key, SAVED)); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  const save = useCallback((next) => { setPins(next); writePins(next, undefined, key, SAVED); }, [key]);
  return [pins, save];
}

// How the favourites are laid out. 0 columns: as many icons as the width takes.
export const COLUMN_COUNTS = [2, 3];
export const ICON_COLUMN_COUNTS = [0, 3, 4, 5, 6];
const DISPLAY = { layout: "list", columns: 2, iconColumns: 0, hasNames: false, hasColors: false };

/** What was saved on this device; "icons" alone is the choice of 0.403. A value that is not offered falls back. */
export function parseDisplay(raw) {
  if (raw === "icons") return { ...DISPLAY, layout: "icons" };
  let saved;
  try { saved = JSON.parse(raw) || {}; } catch { saved = {}; }
  const one = (name, offered) => (offered.includes(saved[name]) ? saved[name] : DISPLAY[name]);
  return { layout: one("layout", ["list", "columns", "icons"]), columns: one("columns", COLUMN_COUNTS), iconColumns: one("iconColumns", ICON_COLUMN_COUNTS), hasNames: one("hasNames", [true, false]), hasColors: one("hasColors", [true, false]) };
}

// The narrowest cell: every choice fits the usual width; in a narrower sidebar the grid takes fewer columns.
export function gridStyle({ layout, columns, iconColumns, hasNames }) {
  if (layout === "list") return undefined;
  const count = layout === "columns" ? columns : iconColumns;
  const min = layout === "columns" ? (columns === 2 ? 92 : 80) : hasNames ? (count > 4 ? 39 : 52) : count ? 28 : 32;
  return { gridTemplateColumns: `repeat(auto-fill, minmax(max(${min}px, ${count ? `calc(100% / ${count} - var(--ny-space-1))` : "0px"}), 1fr))` };
}

const HUES = { dashboard: "agents", projects: "projects", todos: "todos", missions: "files", multichat: "quotas", notes: "notes", plans: "admin", playbooks: "scheduled", shared: "shared" };
export const hueOf = (id) => HUES[id] || "plugins";

export function useSidebarDisplay(key) {
  const read = () => { try { return parseDisplay(localStorage.getItem(key)); } catch { return DISPLAY; } };
  const [display, setDisplay] = useState(read);
  useEffect(() => setDisplay(read()), [key]);
  const save = useCallback((next) => {
    setDisplay(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage refused: kept for the session */ }
  }, [key]);
  return [display, save];
}
