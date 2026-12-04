// SPDX-License-Identifier: AGPL-3.0-only
// Frees localStorage by removing view caches ("noyau-cache-*"), oldest first: at least half of them, more until `needed` characters are freed.
export function evictViewCaches(storage, needed = 0) {
  const entries = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key?.startsWith("noyau-cache-")) continue;
    const raw = storage.getItem(key) || "";
    let at = 0; try { at = JSON.parse(raw)?.at || 0; } catch { /* unreadable: evict first */ }
    entries.push({ key, at, size: key.length + raw.length });
  }
  entries.sort((a, b) => a.at - b.at);
  let freed = 0; let removed = 0;
  for (const entry of entries) {
    if (freed >= needed && removed >= Math.ceil(entries.length / 2)) break;
    storage.removeItem(entry.key); freed += entry.size; removed += 1;
  }
  return { removed, freed };
}
