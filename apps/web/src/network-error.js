// SPDX-License-Identifier: AGPL-3.0-only
import { trEnglish } from "./i18n.js";
// Firefox "NetworkError when attempting...", Chrome "Failed to fetch", Safari "Load failed": the request never reached the server.
const RAW = /networkerror|failed to fetch|load failed|network request failed|the network connection was lost|connexion réseau/i;

export function isNetworkFailure(error) {
  if (!error || error.status) return false;
  return error.name === "TypeError" && RAW.test(String(error.message || "")) || RAW.test(String(error.message || ""));
}

// tr injected: this module stays testable under Node, without the translations JSON.
export function friendlyNetworkError(error, tr = trEnglish, online = typeof navigator === "undefined" ? true : navigator.onLine !== false) {
  const message = online
    ? tr("network.noyauServerIsntRespondingRestarting")
    : tr("network.noInternetConnectionNoyauWill");
  return Object.assign(new Error(message), { status: 0, network: true, cause: error });
}

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
