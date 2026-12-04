// SPDX-License-Identifier: AGPL-3.0-only
import { isNative, nativeServer } from "../native-mobile.js";

export const PROFILE_KEY = "noyau:profile";
const requestedProfileId = new URLSearchParams(location.search).get("profile");
if (requestedProfileId) {
  try { localStorage.setItem(PROFILE_KEY, requestedProfileId); } catch { /* stockage optionnel */ }
}

export function activeProfileId() {
  try { return localStorage.getItem(PROFILE_KEY) || ""; } catch { return ""; }
}

export const SIGNED_IN_KEY = "noyau:signed-in";
export function profileCacheKey(key) {
  return `${isNative ? `${nativeServer()}:` : ""}${activeProfileId() || "primary"}:${key}`;
}

const DEVICE_KEY = "noyau:device";

// Identite locale de l'appareil: elle relie la presence a l'abonnement push de cet ecran.
export function deviceId() {
  try {
    const known = localStorage.getItem(DEVICE_KEY);
    if (known) return known;
    const created = `device-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_KEY, created);
    return created;
  } catch {
    return "device-volatile";
  }
}

// Menu du compte (pied de la barre latérale) : plus de bascule entre profils, chacun se connecte avec son propre compte.
export const isAdminProfile = (profile) => Boolean(profile?.primary || profile?.role === "admin");
