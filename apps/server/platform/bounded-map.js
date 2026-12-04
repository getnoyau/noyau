// SPDX-License-Identifier: AGPL-3.0-only
// Stores `value` under `key`, first forgetting the oldest entries so the map never holds more than `limit` keys.
export function setBounded(map, key, value, limit) {
  map.delete(key);
  while (map.size >= limit) map.delete(map.keys().next().value);
  map.set(key, value);
}
