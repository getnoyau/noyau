// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useRef } from "react";

// Administration : dernière réponse de chaque lecture gardée en mémoire (stale-while-revalidate).
// Une lecture déjà connue répond tout de suite avec l'ancienne donnée et la rafraîchit en arrière-plan ;
// les abonnés (useCachedSync) reçoivent la nouvelle si elle diffère. Toute écriture vide le cache.
const store = new Map();
const calledAt = new Map();
const listeners = new Set();
// Un même chemin relu dans les 10 s (sondage, « Actualiser ») passe par le réseau : pas de donnée en retard d'un tour.
const REPEAT_MS = 10_000;
const keyOf = (path) => String(path).replace(/([?&])refresh=1(&|$)/, (_, lead, tail) => (tail ? lead : "")).replace(/[?&]$/, "");

export function cachedApi(api, { now = () => Date.now() } = {}) {
  return (path, options = {}) => {
    const method = String(options.method || "GET").toUpperCase();
    if (method !== "GET") return api(path, options).finally(clearAdminCache);
    const key = keyOf(path);
    const network = api(path, options).then((data) => {
      const before = store.get(key);
      store.set(key, data);
      if (before !== undefined && JSON.stringify(before) !== JSON.stringify(data)) for (const listener of listeners) listener(key, data);
      return data;
    });
    const bypass = key !== path || now() - (calledAt.get(key) ?? -Infinity) < REPEAT_MS;
    calledAt.set(key, now());
    if (!store.has(key) || bypass) return network;
    network.catch(() => {});
    return Promise.resolve(store.get(key));
  };
}

export const peekCached = (path) => store.get(keyOf(path));
export function onCachedUpdate(listener) { listeners.add(listener); return () => listeners.delete(listener); }
export function clearAdminCache() { store.clear(); calledAt.clear(); }

// Affiche la donnée connue avant la première peinture (pas de squelette au retour sur une section),
// puis applique la version rafraîchie en arrière-plan.
export function useCachedSync(path, apply) {
  const latest = useRef(apply);
  latest.current = apply;
  useLayoutEffect(() => { const known = peekCached(path); if (known !== undefined) latest.current(known, { initial: true }); }, [path]);
  useEffect(() => onCachedUpdate((key, data) => { if (key === keyOf(path)) latest.current(data, { initial: false }); }), [path]);
}
