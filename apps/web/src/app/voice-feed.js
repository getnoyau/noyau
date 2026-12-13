// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";

// What the mic just heard. Partial transcriptions arrive several times a second:
// kept outside App state so that only the overlay showing them renders.
let feed = { partial: "", events: [] };
const listeners = new Set();

export const voiceFeed = () => feed;
export function updateVoiceFeed(change) {
  feed = change(feed);
  for (const listener of listeners) listener();
}
export function onVoiceFeed(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const useVoiceFeed = () => useSyncExternalStore(onVoiceFeed, voiceFeed);
