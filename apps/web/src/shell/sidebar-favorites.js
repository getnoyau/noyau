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

// "icons": one row of buttons instead of one line per view.
export function useSidebarDisplay(key) {
  const read = () => { try { return localStorage.getItem(key) === "icons" ? "icons" : "list"; } catch { return "list"; } };
  const [display, setDisplay] = useState(read);
  useEffect(() => setDisplay(read()), [key]);
  const save = useCallback((next) => {
    setDisplay(next);
    try { if (next === "icons") localStorage.setItem(key, next); else localStorage.removeItem(key); } catch { /* storage refused: kept for the session */ }
  }, [key]);
  return [display, save];
}
