// SPDX-License-Identifier: AGPL-3.0-only
// Injected by vite.config.js `define`: importing package.json would inline the whole manifest into the entry bundle.
// Empty in the page a server gives to everyone: strangers must not read the exact version. The page learns it once signed in.
export const APP_VERSION = typeof __NOYAU_VERSION__ === "string" ? __NOYAU_VERSION__ : "0.0.0-dev";
let learnt = "";

const runningEntry = () => globalThis.document?.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src") || null;

/** Version of the build this page runs, from /version.json asked while signed in; unknown while the server runs another build. */
export function learnVersion(info, entry = runningEntry()) {
  if (info?.version && info.entry && info.entry === entry) learnt = info.version;
  return runningVersion();
}
export const runningVersion = () => APP_VERSION || learnt;
