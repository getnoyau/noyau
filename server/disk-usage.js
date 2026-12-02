// SPDX-License-Identifier: AGPL-3.0-only
// Taille d'arborescences, mise en cache : l'admin consulte, il ne doit pas déclencher un parcours disque à chaque rendu.
import fs from "node:fs/promises";
import path from "node:path";

export async function pathSize(target, { maxEntries = 50_000 } = {}) {
  let total = 0;
  let seen = 0;
  const walk = async (current) => {
    if (++seen > maxEntries) return;
    const stat = await fs.lstat(current).catch(() => null);
    if (!stat || stat.isSymbolicLink()) return;
    if (stat.isFile()) total += stat.size;
    else if (stat.isDirectory()) for (const name of await fs.readdir(current).catch(() => [])) await walk(path.join(current, name));
  };
  await walk(target);
  return total;
}

export function cachedSizes({ ttlMs = 60_000, now = () => Date.now() } = {}) {
  const cache = new Map();
  return async (key, paths) => {
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    const parts = await Promise.all(paths.map(async ([label, target]) => [label, await pathSize(target)]));
    const value = { total: parts.reduce((sum, [, size]) => sum + size, 0), parts: Object.fromEntries(parts) };
    cache.set(key, { at: now(), value });
    return value;
  };
}
