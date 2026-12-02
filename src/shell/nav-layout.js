// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from "react";

// Ordre et rubriques masquées de la navigation latérale, propres à cet appareil.
export const NAV_LAYOUT_KEY = "noyau:nav-layout";

export function readNavLayout(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(NAV_LAYOUT_KEY) || "null");
    const list = (items) => (Array.isArray(items) ? [...new Set(items.filter((id) => typeof id === "string" && id.length < 80))].slice(0, 60) : []);
    return { order: list(value?.order), hidden: list(value?.hidden) };
  } catch {
    return { order: [], hidden: [] };
  }
}

// Rubriques déjà classées d'abord, dans l'ordre choisi ; une rubrique nouvelle (plugin, module activé) garde sa place d'origine à la suite.
export function arrangeNav(items, layout) {
  const rank = new Map(layout.order.map((id, index) => [id, index]));
  const known = items.filter((item) => rank.has(item.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
  return [...known, ...items.filter((item) => !rank.has(item.id))];
}

export function moveNav(ids, id, delta) {
  const from = ids.indexOf(id);
  const to = Math.max(0, Math.min(ids.length - 1, from + delta));
  if (from < 0 || from === to) return ids;
  const next = [...ids];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

export function useNavLayout() {
  const [layout, setLayout] = useState(() => readNavLayout());
  useEffect(() => {
    const sync = (event) => { if (event.key === NAV_LAYOUT_KEY) setLayout(readNavLayout()); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const save = useCallback((next) => {
    setLayout(next);
    try {
      if (!next.order.length && !next.hidden.length) localStorage.removeItem(NAV_LAYOUT_KEY);
      else localStorage.setItem(NAV_LAYOUT_KEY, JSON.stringify(next));
    } catch { /* stockage plein ou refusé : réglage gardé pour la session */ }
  }, []);
  return [layout, save];
}
