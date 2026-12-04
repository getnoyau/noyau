// SPDX-License-Identifier: AGPL-3.0-only
// iOS may drop WebView localStorage when the app is killed; without the profile id the app forgets
// the account and its Face ID record. Keep these non-secret keys mirrored in native Preferences.
export const IDENTITY_KEYS = ["noyau:profile", "noyau:native-server"];
const mirrorKey = (key) => `noyau:identity:${key}`;

export async function restoreIdentity({ storage, preferences, keys = IDENTITY_KEYS, timeoutMs = 1500 }) {
  const read = Promise.all(keys.map(async (key) => [key, (await preferences.get({ key: mirrorKey(key) }))?.value ?? null]));
  const entries = await Promise.race([read, new Promise((resolve) => setTimeout(() => resolve([]), timeoutMs))]).catch(() => []);
  const restored = [];
  for (const [key, value] of entries) {
    try { if (value && !storage.getItem(key)) { storage.setItem(key, value); restored.push(key); } } catch { /* storage unavailable */ }
  }
  return restored;
}

// What this page last wrote to each Preferences store: the 30 s save only crosses the native bridge when a value changed.
const written = new WeakMap();

export async function saveIdentity({ storage, preferences, keys = IDENTITY_KEYS }) {
  const last = written.get(preferences) || new Map();
  written.set(preferences, last);
  await Promise.all(keys.map(async (key) => {
    let value = null; try { value = storage.getItem(key); } catch { return; }
    if (last.has(key) && last.get(key) === value) return;
    if (value) await preferences.set({ key: mirrorKey(key), value }); else await preferences.remove({ key: mirrorKey(key) });
    last.set(key, value);
  })).catch(() => {});
}
