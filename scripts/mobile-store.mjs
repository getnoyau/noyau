// SPDX-License-Identifier: AGPL-3.0-only
// "Store" profile of the native apps (App Store, Play): no built-in server address and no background location.

// Without a built-in server, the WebView loads the embedded UI: never the sample address from the tracked capacitor.config.json.
export function bundledServerConfig(config) {
  const server = { ...(config.server || {}) };
  delete server.url;
  server.allowNavigation = (server.allowNavigation || []).filter((host) => host !== "localhost");
  if (!server.allowNavigation.length) delete server.allowNavigation;
  return { ...config, server };
}

const BACKGROUND_MODES = /\n\t<key>UIBackgroundModes<\/key>\n\t<array>[\s\S]*?<\/array>/;
const LOCATION_MODE = "\n\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>location</string>\n\t</array>";

// App Review 2.5.4: background location is only allowed for a location use case. Kept for instance builds.
export function iosInfoPlistProfile(plist, { store }) {
  const without = plist.replace(BACKGROUND_MODES, "");
  return store ? without : without.replace(/\n<\/dict>\n<\/plist>\s*$/, `${LOCATION_MODE}\n</dict>\n</plist>\n`);
}

// native-profile.json, read by NoyauLiveUi: the UI downloaded from the server thus knows the binary's profile
// (store rules, Noyau Connect, App Store listing) instead of freezing it at build time.
export function nativeProfile({ store, noyauHome, iosAppId }) {
  const profile = { store: Boolean(store), noyauHome: Boolean(store || noyauHome) };
  if (store && /^\d{6,12}$/.test(String(iosAppId || ""))) profile.iosAppId = String(iosAppId);
  return profile;
}

// Launch screen logo: the icon mark without its tile, cropped to the drawing (viewBox 88 88 336 336).
export function launchMarkSvg(iconSvg) {
  return iconSvg.replace(/<rect[^>]*\/>/, "").replace(/viewBox="[^"]*"/, 'viewBox="88 88 336 336"').replace(/ width="\d+" height="\d+"/, ' width="336" height="336"');
}

// Splash.imageset: 56 pt at 1x, 2x, 3x scales, placed by LaunchScreen.storyboard on the #0a0d0c background.
export const LAUNCH_MARK_SIZES = [["1x", 56], ["2x", 112], ["3x", 168]];
