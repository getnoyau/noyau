// SPDX-License-Identifier: AGPL-3.0-only
// Which agent's live view is really on screen: it carries the banner's controls, so the banner steps aside for that agent only.
import { useSyncExternalStore } from "react";

let watchedId = null;
const listeners = new Set();

export function setWatchedScreen(sessionId) {
  if (watchedId === sessionId) return;
  watchedId = sessionId;
  for (const listener of listeners) listener();
}

// Leaves another view's mark alone: the next one may have come up before this one went away.
export function clearWatchedScreen(sessionId) {
  if (watchedId === sessionId) setWatchedScreen(null);
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useWatchedScreen = () => useSyncExternalStore(subscribe, () => watchedId);
