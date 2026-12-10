// SPDX-License-Identifier: AGPL-3.0-only
// An unpacked Noyau for Chrome (loaded from the Noyau folder) reloads itself when Noyau ships a newer version,
// so the user never has to open chrome://extensions, even when far from this computer.
export const UPDATE_CHECK_MS = 10 * 60 * 1000;
const RELOADED_KEY = "noyauReloadedFor";

export function isNewer(next, current) {
  const parts = (value) => String(value || "").split(".").map((part) => Number.parseInt(part, 10) || 0);
  const [a, b] = [parts(next), parts(current)];
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}

// busy: a tab is being driven or watched right now; a reload would drop it, so it waits for the next check.
export async function reloadIfOutdated({ client, chromeApi = globalThis.chrome, busy = false }) {
  const self = await chromeApi.management?.getSelf?.().catch(() => null);
  if (self?.installType !== "development" || busy) return false;
  const { version } = (await client.extensionVersion().catch(() => null)) || {};
  if (!isNewer(version, chromeApi.runtime.getManifest().version)) return false;
  // Once per version: files on disk older than Noyau's (another copy) must not reload in a loop.
  const done = (await chromeApi.storage.local.get(RELOADED_KEY).catch(() => ({})))?.[RELOADED_KEY];
  if (done === version) return false;
  await chromeApi.storage.local.set({ [RELOADED_KEY]: version });
  chromeApi.runtime.reload();
  return true;
}
