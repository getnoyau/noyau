// SPDX-License-Identifier: AGPL-3.0-only
// Keeps localStorage under the iOS WebView quota (~5 MB = ~2.5 M UTF-16 characters).
// Only disposable caches are ever removed, in this order; settings, profile and sign-in keys are never touched.
const TIERS = [
  (key) => key.startsWith("noyau-cache-"),
  (key) => key.startsWith("noyau-thumb:"),
  (key) => key === "noyau-recaps-v2",
  (key) => key.startsWith("noyau:conversations"),
];
export const STORAGE_BUDGET = 1_500_000;
const QUOTA_MARGIN = 64_000;

export function isQuotaError(error) {
  return Boolean(error) && (error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED" || error.code === 22 || error.code === 1014);
}

function entries(storage) {
  const list = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key == null) continue;
    const raw = storage.getItem(key) || "";
    list.push({ key, size: key.length + raw.length, raw });
  }
  return list;
}

export function storageUsage(storage) {
  return entries(storage).reduce((total, entry) => total + entry.size, 0);
}

const stampOf = (raw) => { try { const parsed = JSON.parse(raw); return parsed?.at || parsed?.savedAt || 0; } catch { return 0; } };

// Removes disposable caches, oldest first within each tier, until `needed` characters are freed. `keep` is the key being written.
export function freeStorage(storage, needed, { keep = null } = {}) {
  const all = entries(storage);
  let freed = 0; let removed = 0;
  for (const inTier of TIERS) {
    if (freed >= needed) break;
    const tier = all.filter((entry) => entry.key !== keep && inTier(entry.key)).map((entry) => ({ ...entry, at: stampOf(entry.raw) })).sort((a, b) => a.at - b.at);
    for (const entry of tier) {
      if (freed >= needed) break;
      storage.removeItem(entry.key); freed += entry.size; removed += 1;
    }
  }
  return { freed, removed };
}

export function trimToBudget(storage, budget = STORAGE_BUDGET) {
  const used = storageUsage(storage);
  if (used <= budget) return { freed: 0, removed: 0, used };
  return { ...freeStorage(storage, used - Math.floor(budget * 0.8)), used };
}

// Every localStorage write in the app goes through this: a full storage frees caches and retries once instead of failing.
export function installStorageGuard(storage = globalThis.localStorage, proto = globalThis.Storage?.prototype) {
  if (!storage || !proto || proto.setItem.noyauGuard) return false;
  const original = proto.setItem;
  const guarded = function setItem(key, value) {
    try { return original.call(this, key, value); } catch (error) {
      if (this !== storage || !isQuotaError(error)) throw error;
      const { freed } = freeStorage(this, String(key).length + String(value).length + QUOTA_MARGIN, { keep: String(key) });
      if (!freed) throw error;
      return original.call(this, key, value);
    }
  };
  guarded.noyauGuard = true;
  proto.setItem = guarded;
  try { trimToBudget(storage); } catch { /* storage unreadable: the guard still retries writes */ }
  return true;
}
