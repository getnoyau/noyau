// SPDX-License-Identifier: AGPL-3.0-only
// Profile of the native binary (store rules, Noyau Connect, App Store id), known at runtime instead of frozen in the
// build: the UI downloaded from the server (apps/web/src/live-ui.js) is the server's own build and carries no store flag.
// The UI bundled in the app writes its build profile at start; NoyauLiveUi.info() confirms it from native-profile.json.
import { Capacitor } from "@capacitor/core";

const KEY = "noyau:native-profile";
const env = import.meta.env || {};

export function buildProfile(values = env) {
  if (values.VITE_NOYAU_BUNDLED !== "1" && values.VITE_NOYAU_STORE !== "1") return null;
  const store = values.VITE_NOYAU_STORE === "1";
  const profile = { store, noyauHome: store || values.VITE_NOYAU_HOME === "1" };
  if (/^\d{6,12}$/.test(String(values.VITE_NOYAU_IOS_APP_ID || ""))) profile.iosAppId = String(values.VITE_NOYAU_IOS_APP_ID);
  return profile;
}

export function cleanProfile(value) {
  if (!value || typeof value !== "object") return null;
  const profile = { store: value.store === true, noyauHome: value.store === true || value.noyauHome === true };
  if (/^\d{6,12}$/.test(String(value.iosAppId || ""))) profile.iosAppId = String(value.iosAppId);
  return profile;
}

export function storedProfile(storage = globalThis.localStorage) {
  try { return cleanProfile(JSON.parse(storage?.getItem(KEY) || "null")); } catch { return null; }
}

export function storeProfile(profile, storage = globalThis.localStorage) {
  try { storage?.setItem(KEY, JSON.stringify(cleanProfile(profile))); } catch { /* stockage plein ou interdit */ }
}

export const sameProfile = (left, right) => JSON.stringify(cleanProfile(left)) === JSON.stringify(cleanProfile(right));

// A UI built for the app trusts its own flags. Any other UI inside the app (the server's build loaded by NoyauLiveUi)
// reads what the bundled UI or the native side recorded; unknown on the app's local origin means store rules,
// the strictest case, until NoyauLiveUi.info() answers. Browsers and instance apps (the server's own origin) get none.
export function resolveNativeProfile({ build = buildProfile(), native, local, storage = globalThis.localStorage } = {}) {
  if (build) {
    if (native) storeProfile(build, storage);
    return build;
  }
  if (!native || !local) return { store: false, noyauHome: env.VITE_NOYAU_HOME === "1" };
  return storedProfile(storage) || { store: true, noyauHome: true };
}

function detect() {
  const native = Capacitor.isNativePlatform();
  const where = globalThis.location;
  const local = Boolean(where) && (where.protocol === "capacitor:" || (where.protocol === "https:" && where.hostname === "localhost"));
  return resolveNativeProfile({ native, local });
}

export const NATIVE_PROFILE = detect();
