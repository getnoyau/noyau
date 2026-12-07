// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";

// Quota readings published by the app, for widgets outside the views that receive them as props (top bar rings).
let state = { quotas: null, assistants: null, primaryProfile: false, refresh: null };
const listeners = new Set();

export function publishQuotaState(next) {
  if (Object.keys(next).every((key) => state[key] === next[key])) return;
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export function useQuotaState() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => state);
}
