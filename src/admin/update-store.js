// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";

// Nouvelle version de Noyau, pour la pastille de l'entrée Administration. Rempli seulement pour un admin (main.jsx).
let state = { available: false, version: null };
const listeners = new Set();

export function setUpdateAvailability(next) {
  const value = { available: Boolean(next?.available), version: next?.available ? next.latest?.version || null : null };
  if (value.available === state.available && value.version === state.version) return;
  state = value;
  for (const listener of listeners) listener();
}

export async function refreshUpdateAvailability(api) {
  try { setUpdateAvailability(await api("/api/admin/update")); } catch { /* hors ligne ou pas admin : rien à montrer */ }
}

const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
const snapshot = () => state;
export const useUpdateAvailability = () => useSyncExternalStore(subscribe, snapshot, snapshot);
