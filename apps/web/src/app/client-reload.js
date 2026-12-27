// SPDX-License-Identifier: AGPL-3.0-only
import { TOUCH_MODE } from "./preferences.js";
import { activeProfileId } from "./profile.js";

export const VERSION_KEY = "noyau:version";
export const RECONNECT_RELOAD_WINDOW_MS = 120_000;

export function appPath(parameters = {}) {
  const search = new URLSearchParams();
  if (TOUCH_MODE) search.set("touch", "1");
  if (activeProfileId()) search.set("profile", activeProfileId());
  Object.entries(parameters).forEach(([key, value]) => search.set(key, String(value)));
  const query = search.toString();
  // Vite base: "/" on a Noyau server, "/noyau/" for the GitHub Pages demo.
  const base = import.meta.env.BASE_URL || "/";
  return query ? `${base}?${query}` : base;
}

export async function purgeClient() {
  try {
    if (window.caches?.keys) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch { /* ignore */ }
  try {
    const registrations = await navigator.serviceWorker?.getRegistrations?.();
    await Promise.all((registrations || []).map((registration) => registration.unregister()));
  } catch { /* ignore */ }
}

// Loads the page past the service worker: the browser asks the server itself and can show its certificate warning.
// Caches stay, so what is kept offline is not lost if the server turns out to be simply down.
export async function reconnect(url) {
  try { await Promise.all(((await navigator.serviceWorker?.getRegistrations?.()) || []).map((registration) => registration.unregister())); } catch { /* reloaded all the same */ }
  if (url) location.replace(url); else location.reload();
}

export async function hardReset() {
  await purgeClient();
  try { localStorage.removeItem(VERSION_KEY); } catch { /* ignore */ }
  location.replace(appPath({ reset: Date.now() }));
}

// Settings « reload »: always the server's latest build, without any cached copy.
export async function reloadLatest() {
  let version = Date.now().toString(36);
  try {
    const response = await fetch("/version.json", { cache: "no-store" });
    if (response.ok) {
      const info = await response.json();
      version = info.release || info.build || info.version || version;
    }
  } catch { /* a network reload stays possible */ }
  await purgeClient();
  try { localStorage.setItem(VERSION_KEY, version); } catch { /* optional storage */ }
  location.replace(appPath({ view: "settings", v: version, refresh: Date.now() }));
}
