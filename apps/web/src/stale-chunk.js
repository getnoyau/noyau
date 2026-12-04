// SPDX-License-Identifier: AGPL-3.0-only
// A deploy replaces the hashed chunks: an open page then asks for files that no longer exist. One automatic reload fixes it.
const RELOAD_KEY = "noyau:chunk-reload-at";
export function isStaleChunkError(error) {
  return /dynamically imported module|Importing a module script failed|error loading dynamically|Failed to fetch|Load failed|ChunkLoadError/i.test(`${error?.name || ""} ${error?.message || error || ""}`);
}
export function reloadForStaleChunk(error, { storage = globalThis.sessionStorage, reload = () => globalThis.location?.reload(), now = Date.now() } = {}) {
  if (!isStaleChunkError(error)) return false;
  let last = 0;
  try { last = Number(storage?.getItem(RELOAD_KEY)) || 0; } catch {}
  if (now - last < 60_000) return false;
  try { storage?.setItem(RELOAD_KEY, String(now)); } catch {}
  reload();
  return true;
}
