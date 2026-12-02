// SPDX-License-Identifier: AGPL-3.0-only
// Store app lifecycle: rating prompt, store updates and app/server compatibility. Plugins stay behind this runtime so
// the prompts can be rendered and tested in a browser with a fake one.
import { Capacitor } from "@capacitor/core";
import { AppReview } from "@capawesome/capacitor-app-review";
import { AppUpdate, AppUpdateAvailability } from "@capawesome/capacitor-app-update";
import { version as APP_VERSION } from "../package.json";
import { isNative, nativeServer } from "./native-mobile.js";
import { nativeAppVersion } from "./live-ui.js";
import { NATIVE_PROFILE, buildProfile } from "./native-profile.js";
import { STORE_BUILD } from "./native-store.js";

export const ANDROID_PACKAGE = "com.getnoyau.app";
export const IOS_APP_ID = NATIVE_PROFILE.iosAppId || "";
export const STORE_APP = isNative && STORE_BUILD;

const RATING_KEY = "noyau:app-rating";
const UPDATE_KEY = "noyau:app-update";
const UPDATE_EVERY = 12 * 60 * 60 * 1000;

const readJson = (key) => { try { return JSON.parse(localStorage.getItem(key) || "null") || {}; } catch { return {}; } };
const writeJson = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage optional */ } };

const platform = () => Capacitor.getPlatform();
// The iOS listing needs its numeric id; without it the store cannot be opened from the app.
export const canOpenStore = (name = platform()) => name === "android" || Boolean(IOS_APP_ID);
const storeTarget = () => (platform() === "ios" ? { appId: IOS_APP_ID } : { androidPackageName: ANDROID_PACKAGE });

export const nativeAppRuntime = {
  // The binary's version, not this UI's: a UI downloaded from the server carries the server's version.
  get appVersion() { return nativeAppVersion({ bundledBuild: Boolean(buildProfile()), buildVersion: APP_VERSION }); },
  platform,
  now: () => Date.now(),
  readRating: () => readJson(RATING_KEY),
  saveRating: (state) => writeJson(RATING_KEY, state),
  readUpdate: () => readJson(UPDATE_KEY),
  saveUpdate: (state) => writeJson(UPDATE_KEY, state),
  async serverInfo() {
    const response = await fetch(new URL("/version.json", nativeServer()).href, { cache: "no-store" });
    if (!response.ok) throw new Error(`version ${response.status}`);
    return response.json();
  },
  // { available, version, immediate } from the store; never throws (sideloaded APKs have no Play listing).
  async storeUpdate() {
    try {
      const info = await AppUpdate.getAppUpdateInfo();
      return { available: info.updateAvailability === AppUpdateAvailability.UPDATE_AVAILABLE, version: info.availableVersionName || "", immediate: Boolean(info.immediateUpdateAllowed) };
    } catch { return { available: false, version: "", immediate: false }; }
  },
  // Google Play installs in place; the App Store only opens the listing.
  async installUpdate({ immediate } = {}) {
    if (platform() === "android" && immediate) { await AppUpdate.performImmediateUpdate(); return; }
    if (canOpenStore()) await AppUpdate.openAppStore(storeTarget());
  },
  canOpenStore: () => canOpenStore(),
  // The system sheet may decide not to show (store quotas): the prompt never insists afterwards.
  requestReview: () => AppReview.requestReview(),
  openReviewPage: () => AppReview.openAppStore(platform() === "ios" ? { appId: IOS_APP_ID } : undefined),
};

// Cached store check: at most every 12 hours, and a dismissed version stays dismissed.
export async function checkStoreUpdate(runtime, { force = false } = {}) {
  const saved = runtime.readUpdate();
  const now = runtime.now();
  if (!force && saved.checkedAt && now - saved.checkedAt < UPDATE_EVERY) return saved;
  const result = { ...saved, ...(await runtime.storeUpdate()), checkedAt: now };
  runtime.saveUpdate(result);
  return result;
}
