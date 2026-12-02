// SPDX-License-Identifier: AGPL-3.0-only
// Firefox « NetworkError when attempting… », Chrome « Failed to fetch », Safari « Load failed » : la requête n'a jamais atteint le serveur.
const RAW = /networkerror|failed to fetch|load failed|network request failed|the network connection was lost|connexion réseau/i;

export function isNetworkFailure(error) {
  if (!error || error.status) return false;
  return error.name === "TypeError" && RAW.test(String(error.message || "")) || RAW.test(String(error.message || ""));
}

// tr injecté : ce module reste testable sous Node, sans le JSON des traductions.
export function friendlyNetworkError(error, tr = (text) => text, online = typeof navigator === "undefined" ? true : navigator.onLine !== false) {
  const message = online
    ? tr("Le serveur Noyau ne répond pas (redémarrage ou connexion instable). Réessaie dans quelques secondes.")
    : tr("Pas de connexion internet. Noyau réessaiera dès que tu seras reconnecté.");
  return Object.assign(new Error(message), { status: 0, network: true, cause: error });
}

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
