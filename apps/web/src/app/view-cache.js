// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { evictViewCaches } from "../view-cache-evict.js";
import { profileCacheKey } from "./profile.js";

// Cache leger par vue: on repeint la derniere donnee connue puis on rafraichit en fond.
export const viewCache = new Map();

export function cachedView(key) {
  const scopedKey = profileCacheKey(key);
  if (viewCache.has(scopedKey)) return viewCache.get(scopedKey);
  try {
    const raw = localStorage.getItem(`noyau-cache-${scopedKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    viewCache.set(scopedKey, parsed.value);
    return parsed.value;
  } catch {
    return null;
  }
}

export function cachedAt(key) {
  try { return JSON.parse(localStorage.getItem(`noyau-cache-${profileCacheKey(key)}`) || "null")?.at || null; } catch { return null; }
}

const viewStoredAt = new Map();
const viewStoreTimers = new Map();
function writeView(scopedKey) {
  viewStoreTimers.delete(scopedKey);
  const now = Date.now();
  viewStoredAt.set(scopedKey, now);
  const item = JSON.stringify({ value: viewCache.get(scopedKey), at: now });
  try { localStorage.setItem(`noyau-cache-${scopedKey}`, item); } catch {
    // Full storage (iOS WebView ~5 MB): drop the oldest view caches, never settings or sign-in, then retry once.
    try { evictViewCaches(localStorage, item.length); localStorage.setItem(`noyau-cache-${scopedKey}`, item); } catch { /* stockage optionnel */ }
  }
}
export function storeView(key, value) {
  const scopedKey = profileCacheKey(key);
  viewCache.set(scopedKey, value);
  // localStorage bloque l'interface: la mémoire reste à jour, le disque suit au plus toutes les 15 s, avec la dernière valeur.
  const wait = 15_000 - (Date.now() - (viewStoredAt.get(scopedKey) || 0));
  if (wait <= 0) { clearTimeout(viewStoreTimers.get(scopedKey)); writeView(scopedKey); return; }
  if (!viewStoreTimers.has(scopedKey)) viewStoreTimers.set(scopedKey, setTimeout(() => writeView(scopedKey), wait));
}

// State that shows the last known value at once and keeps it for the next visit (memory, then localStorage).
export function useCachedView(key, fallback) {
  const [value, setValue] = useState(() => cachedView(key) ?? fallback);
  const seeded = useRef(value);
  useEffect(() => { if (value !== seeded.current) storeView(key, value); }, [key, value]);
  return [value, setValue];
}

// Last « all notes » listing: the rail and list come back at once while Notes refreshes.
export const notesCache = { get: () => cachedView("notes"), set: (value) => storeView("notes", value) };
// Project files lists, per project and profile: a revisit, even after a reload of the app, shows them at once.
export const projectFilesMemo = {
  has: (key) => cachedView(`files:${key}`) != null,
  get: (key) => cachedView(`files:${key}`),
  set: (key, value) => storeView(`files:${key}`, value),
};
