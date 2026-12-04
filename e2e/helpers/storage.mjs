// SPDX-License-Identifier: AGPL-3.0-only
// Seeds the web storage the app reads at boot, before any page script runs.

/**
 * @param {import("@playwright/test").Page | import("@playwright/test").BrowserContext} target
 * @param {{ lang?: string, theme?: string, demoTheme?: string, demo?: boolean, tourSeen?: boolean,
 *   local?: Record<string, string>, session?: Record<string, string>, remove?: string[] }} options
 */
export async function seedStorage(target, options = {}) {
  const { lang = "fr", theme, demoTheme, demo = false, tourSeen = false, local = {}, session = {}, remove = [] } = options;
  const localEntries = {};
  if (lang) localEntries["noyau:lang"] = lang;
  if (demo) localEntries["noyau:demo"] = "1";
  if (theme) localEntries["noyau:theme"] = theme;
  if (demoTheme) localEntries["noyau:demo-theme"] = demoTheme;
  Object.assign(localEntries, local);
  const sessionEntries = {};
  if (tourSeen) sessionEntries["noyau:demo-tour-seen"] = "1";
  Object.assign(sessionEntries, session);
  await target.addInitScript(writeStorage, { localEntries, sessionEntries, remove });
}

/** Runs in the page: plain function, serialized by Playwright. */
function writeStorage({ localEntries, sessionEntries, remove }) {
  for (const [key, value] of Object.entries(localEntries)) localStorage.setItem(key, value);
  for (const key of remove) localStorage.removeItem(key);
  for (const [key, value] of Object.entries(sessionEntries)) sessionStorage.setItem(key, value);
}

/** Demo mode with the same theme for the app and the demo data. */
export function seedDemo(target, { theme, ...options } = {}) {
  return seedStorage(target, { demo: true, theme, demoTheme: theme, ...options });
}
