// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useRef } from "react";

// Administration: last response of each read kept in memory (stale-while-revalidate).
// A known read answers right away with the old data and refreshes it in the background;
// subscribers (useCachedSync) get the new data if it differs. Any write clears the cache.
const store = new Map();
const calledAt = new Map();
const listeners = new Set();
// The same path re-read within 10 s (polling, "Refresh") goes to the network: no data one round behind.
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

// Shows the known data before the first paint (no skeleton when coming back to a section),
// then applies the version refreshed in the background.
export function useCachedSync(path, apply) {
  const latest = useRef(apply);
  latest.current = apply;
  useLayoutEffect(() => { const known = peekCached(path); if (known !== undefined) latest.current(known, { initial: true }); }, [path]);
  useEffect(() => onCachedUpdate((key, data) => { if (key === keyOf(path)) latest.current(data, { initial: false }); }), [path]);
}
