// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";

// New version of Noyau or of a plugin, for the badge on the Administration entry. Only filled for an admin (app/shell.jsx).
let state = { available: false, version: null, plugins: 0 };
const listeners = new Set();

function change(next) {
  const value = { ...state, ...next };
  if (Object.keys(value).every((key) => value[key] === state[key])) return;
  state = value;
  for (const listener of listeners) listener();
}

export const setUpdateAvailability = (next) => change({ available: Boolean(next?.available), version: next?.available ? next.latest?.version || null : null });
export const setPluginUpdateCount = (count) => change({ plugins: count });

export async function refreshUpdateAvailability(api) {
  try { setUpdateAvailability(await api("/api/admin/update")); } catch { /* offline or not admin: nothing to show */ }
}

// refresh=1 goes past the cache of Administration (admin-cache.js).
export async function refreshPluginUpdates(api) {
  try { setPluginUpdateCount((await api("/api/plugins/updates?refresh=1")).updates?.length || 0); } catch { /* offline, or a machine key that may not read it */ }
}

const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
const snapshot = () => state;
export const useUpdateAvailability = () => useSyncExternalStore(subscribe, snapshot, snapshot);
