// SPDX-License-Identifier: AGPL-3.0-only
// Light demo checks, kept apart so the demo data and router stay out of the entry bundle.
const KEY = "noyau:demo";

// Build statique (GitHub Pages) : VITE_NOYAU_DEMO=1, la démo est toujours active et il n'y a aucun serveur.
export const STATIC_DEMO = import.meta.env?.VITE_NOYAU_DEMO === "1";

export function demoRequested(search = location.search, storage = localStorage, forced = STATIC_DEMO) {
  if (forced) return true;
  const flag = new URLSearchParams(search).get("demo");
  try {
    if (flag === "0") storage.removeItem(KEY);
    else if (flag !== null) storage.setItem(KEY, ["empty", "heavy"].includes(flag) ? flag : "1");
    return ["1", "empty", "heavy"].includes(storage.getItem(KEY));
  } catch { return flag !== null && flag !== "0"; }
}

export function demoEmpty(storage = localStorage) {
  try { return storage.getItem(KEY) === "empty"; } catch { return false; }
}

export function demoHeavy(storage = localStorage) {
  try { return storage.getItem(KEY) === "heavy"; } catch { return false; }
}

// ?theme=light|noyau|moving-castle choisit le thème du profil fictif (captures sombre / clair).
export function demoTheme(search = location.search, storage = localStorage) {
  const value = new URLSearchParams(search).get("theme");
  try { if (value) storage.setItem("noyau:demo-theme", value); return storage.getItem("noyau:demo-theme") || "noyau"; } catch { return value || "noyau"; }
}
