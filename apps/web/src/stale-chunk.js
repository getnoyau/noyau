// SPDX-License-Identifier: AGPL-3.0-only
import { askVersion } from "./server-link.js";

// A deploy replaces the hashed chunks: an open page then asks for files that no longer exist. One automatic reload fixes it.
const RELOAD_KEY = "noyau:chunk-reload-at";
// Leaving the page cancels its downloads in Firefox and Safari: reloading then would bring the person back to it.
const LEAVING_MS = 5_000;
let leavingAt = -Infinity;
export function notePageLeaving(now = Date.now()) { leavingAt = now; }
export function notePageShown() { leavingAt = -Infinity; }
globalThis.addEventListener?.("beforeunload", () => notePageLeaving());
globalThis.addEventListener?.("pageshow", notePageShown);
export function isStaleChunkError(error) {
  return /dynamically imported module|Importing a module script failed|error loading dynamically|Failed to fetch|Load failed|ChunkLoadError/i.test(`${error?.name || ""} ${error?.message || error || ""}`);
}
// How long a screen keeps its loading state for a download cancelled by leaving; 0: show the error now.
export function leavingMsLeft(error, now = Date.now()) {
  return isStaleChunkError(error) ? Math.max(0, leavingAt + LEAVING_MS - now) : 0;
}
export function reloadForStaleChunk(error, { storage = globalThis.sessionStorage, reload = () => globalThis.location?.reload(), now = Date.now() } = {}) {
  if (!isStaleChunkError(error) || leavingMsLeft(error, now)) return false;
  let last = 0;
  try { last = Number(storage?.getItem(RELOAD_KEY)) || 0; } catch {}
  if (now - last < 60_000) return false;
  try { storage?.setItem(RELOAD_KEY, String(now)); } catch {}
  reload();
  return true;
}
// A failed download means a replaced build only if the server answers: without a connection, reloading would lose the page.
export async function reloadIfReplaced(error, { ask = askVersion, ...options } = {}) {
  if (!isStaleChunkError(error) || globalThis.navigator?.onLine === false) return false;
  const isAnswering = await ask().then((response) => response.ok, () => false);
  return isAnswering && reloadForStaleChunk(error, options);
}
