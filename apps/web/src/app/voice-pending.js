// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";

// The card waiting for a spoken or tapped answer. Kept outside the views: going to another page by voice must not lose it.
let pending = null;
let timer = null;
const listeners = new Set();
const emit = () => { for (const listener of listeners) listener(); };

export const voicePending = () => pending;
export function setVoicePending(next) {
  clearTimeout(timer);
  pending = next;
  // Same short life as on the server: an old question must not stay on screen.
  if (next) timer = setTimeout(() => setVoicePending(null), Math.max(0, next.expiresAt - Date.now()));
  emit();
}
export const clearVoicePending = (id) => { if (!id || pending?.id === id) setVoicePending(null); };
export const useVoicePending = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, voicePending);
