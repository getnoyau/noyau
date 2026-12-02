// SPDX-License-Identifier: AGPL-3.0-only
// Profil « store » des apps natives (App Store, Play) : sans adresse de serveur intégrée ni position en arrière-plan.

// Sans serveur intégré, la WebView charge l'interface embarquée : jamais l'adresse d'exemple du capacitor.config.json suivi.
export function bundledServerConfig(config) {
  const server = { ...(config.server || {}) };
  delete server.url;
  server.allowNavigation = (server.allowNavigation || []).filter((host) => host !== "localhost");
  if (!server.allowNavigation.length) delete server.allowNavigation;
  return { ...config, server };
}

const BACKGROUND_MODES = /\n\t<key>UIBackgroundModes<\/key>\n\t<array>[\s\S]*?<\/array>/;
const LOCATION_MODE = "\n\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>location</string>\n\t</array>";

// App Review 2.5.4 : la position en arrière-plan n'est admise que pour un usage de localisation. Gardée pour les builds d'instance.
export function iosInfoPlistProfile(plist, { store }) {
  const without = plist.replace(BACKGROUND_MODES, "");
  return store ? without : without.replace(/\n<\/dict>\n<\/plist>\s*$/, `${LOCATION_MODE}\n</dict>\n</plist>\n`);
}

// native-profile.json, lu par NoyauLiveUi : l'interface téléchargée du serveur connaît ainsi le profil du binaire
// (règles des stores, Noyau Connect, fiche App Store) au lieu de le figer au build.
export function nativeProfile({ store, noyauHome, iosAppId }) {
  const profile = { store: Boolean(store), noyauHome: Boolean(store || noyauHome) };
  if (store && /^\d{6,12}$/.test(String(iosAppId || ""))) profile.iosAppId = String(iosAppId);
  return profile;
}

// Logo de l'écran de lancement : le mark de l'icône sans sa tuile, recadré sur le dessin (viewBox 88 88 336 336).
export function launchMarkSvg(iconSvg) {
  return iconSvg.replace(/<rect[^>]*\/>/, "").replace(/viewBox="[^"]*"/, 'viewBox="88 88 336 336"').replace(/ width="\d+" height="\d+"/, ' width="336" height="336"');
}

// Splash.imageset : 56 pt aux échelles 1x, 2x, 3x, posé par LaunchScreen.storyboard sur le fond #0a0d0c.
export const LAUNCH_MARK_SIZES = [["1x", 56], ["2x", 112], ["3x", 168]];
