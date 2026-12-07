// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";

// New Noyau version, for the badge on the Administration entry. Only filled for an admin (main.jsx).
let state = { available: false, version: null };
const listeners = new Set();

export function setUpdateAvailability(next) {
  const value = { available: Boolean(next?.available), version: next?.available ? next.latest?.version || null : null };
  if (value.available === state.available && value.version === state.version) return;
  state = value;
  for (const listener of listeners) listener();
}

export async function refreshUpdateAvailability(api) {
  try { setUpdateAvailability(await api("/api/admin/update")); } catch { /* offline or not admin: nothing to show */ }
}

const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
const snapshot = () => state;
export const useUpdateAvailability = () => useSyncExternalStore(subscribe, snapshot, snapshot);
