// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";
import { Capacitor } from "@capacitor/core";

// Modules optionnels (Reglages > Modules, .data/features.json ou NOYAU_DISABLED_MODULES).
const CACHE_KEY = "noyau:modules";
const ALL_ON = { projects: true, todos: true, notes: true, calendar: false, groceries: false, budget: false };
const listeners = new Set();
// App native jamais synchronisée : réglages du serveur inconnus, on garde ouverts les modules du mode hors ligne.
const OFFLINE_NATIVE = { todos: true, calendar: true, groceries: true };
let modules = (() => {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    const native = Capacitor.isNativePlatform();
    return { ...ALL_ON, ...(!cached && native ? OFFLINE_NATIVE : {}), ...JSON.parse(cached || "{}") };
  } catch { return { ...ALL_ON }; }
})();

export function setModules(next) {
  modules = { ...ALL_ON, ...(next || {}) };
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(modules)); } catch {}
  for (const listener of listeners) listener();
}

export function moduleEnabled(id) {
  return modules[id] !== false;
}

export function useModules() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => modules);
}

export function viewModule(view) {
  if (!view) return null;
  if (view === "finances" || view.startsWith("finance-")) return "budget";
  if (view === "map") return "projects";
  return ["projects", "todos", "notes", "calendar", "groceries"].includes(view) ? view : null;
}

// Widgets de l'accueil autorisés par l'administrateur (GET /api/config), gardés pour le prochain démarrage.
const WIDGETS_KEY = "noyau:home-widgets-allowed";
const widgetListeners = new Set();
let allowedWidgets = (() => { try { return JSON.parse(localStorage.getItem(WIDGETS_KEY) || "null"); } catch { return null; } })();

export function setAllowedWidgets(next) {
  allowedWidgets = next && typeof next === "object" ? { ...next } : null;
  try { localStorage.setItem(WIDGETS_KEY, JSON.stringify(allowedWidgets)); } catch {}
  for (const listener of widgetListeners) listener();
}

export function useAllowedWidgets() {
  return useSyncExternalStore((listener) => { widgetListeners.add(listener); return () => widgetListeners.delete(listener); }, () => allowedWidgets);
}
