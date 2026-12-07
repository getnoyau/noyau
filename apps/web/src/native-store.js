// SPDX-License-Identifier: AGPL-3.0-only
// Store app (App Store, Play): no built-in server address, connect by QR or address, serverless demo.
import { validateNativeServer } from "./native-connection.js";
import { NATIVE_PROFILE } from "./native-profile.js";

// Store rules (no external payment, no background location): from the binary's profile, not the build of this UI.
export const STORE_BUILD = NATIVE_PROFILE.store;
export const PROJECT_URL = "https://getnoyau.com";
const DEMO_KEY = "noyau:demo";

// QR content: the address shown in Settings > Phone (https://host:port/...) or a noyau://connect?server=... link
export function serverFromScan(text) {
  const value = String(text || "").trim();
  let url;
  try { url = new URL(value); } catch { throw new Error("This QR code doesn't contain a Noyau address."); }
  if (url.protocol === "noyau:") {
    const server = url.searchParams.get("server");
    if (!server) throw new Error("This QR code doesn't contain a Noyau address.");
    return validateNativeServer(server);
  }
  if (url.username || url.password) throw new Error("HTTPS server address required, without a path or credentials.");
  if (url.protocol !== "https:") throw new Error("HTTPS address required: this QR code points to an unencrypted address.");
  return validateNativeServer(url.origin);
}

// Demo: fake data from src/demo, installed at startup; reload to start from a clean state.
export function nativeDemoActive(storage = globalThis.localStorage) {
  try { return storage?.getItem(DEMO_KEY) === "1"; } catch { return false; }
}
const BEFORE_KEY = "noyau:demo-before";
const TOUR_KEY = "noyau:demo-tour";
const keysOf = (storage) => Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(Boolean);
// Keys present before the demo are recorded: on exit, everything the demo wrote (fake profile, caches) is removed.
export function startNativeDemo(storage = globalThis.localStorage, reload = () => location.replace("/")) {
  storage.setItem(BEFORE_KEY, JSON.stringify(keysOf(storage)));
  storage.setItem(DEMO_KEY, "1");
  storage.setItem(TOUR_KEY, "1");
  reload();
}
// Guided tour (apps/web/src/demo/demo-tour.js) only once, on first display after "Try the demo".
export function takeNativeDemoTour(storage = globalThis.localStorage) {
  try { if (storage.getItem(TOUR_KEY) !== "1") return false; storage.removeItem(TOUR_KEY); return true; } catch { return false; }
}
export function stopNativeDemo(storage = globalThis.localStorage, reload = () => location.replace("/")) {
  let before = null;
  try { before = new Set(JSON.parse(storage.getItem(BEFORE_KEY))); } catch { /* unknown state: only remove demo data */ }
  for (const key of keysOf(storage)) if (before ? !before.has(key) : /(^|:)demo(:|$)/.test(key)) storage.removeItem(key);
  storage.removeItem(BEFORE_KEY); storage.removeItem(DEMO_KEY);
  reload();
}
