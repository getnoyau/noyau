// SPDX-License-Identifier: AGPL-3.0-only
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { tr } from "../i18n.js";
import { rememberSessionToken } from "../session-token.js";
import { passkeyDevice, passkeyDeviceName, passkeyHostUsable, passkeyLabel } from "./passkey-label.js";

const device = () => passkeyDevice(navigator.userAgent, navigator.maxTouchPoints || 0);
export const currentPasskeyLabel = () => tr(passkeyLabel(device()));
export const currentDeviceName = () => tr(passkeyDeviceName(device()));

// Les applications natives ont leur propre biométrie : les clés d'accès ne concernent que le navigateur et la PWA.
export function passkeysUsable({ native = false } = {}) {
  return !native && typeof window !== "undefined" && browserSupportsWebAuthn() && passkeyHostUsable(location.hostname, window.isSecureContext);
}
export async function platformPasskeyAvailable() {
  try { return await platformAuthenticatorIsAvailable(); } catch { return false; }
}

// Indice local seulement : le serveur reste la référence, mais on évite de proposer un geste sans clé sur cet appareil.
const hintKey = (profileId) => `noyau:passkey:${location.host}:${profileId}`;
const offerKey = (profileId) => `noyau:passkey-offer-dismissed:${location.host}:${profileId}`;
const storage = (fn) => { try { return fn(localStorage); } catch { return null; } };
export const rememberPasskey = (profileId, present = true) => storage((store) => (present ? store.setItem(hintKey(profileId), "1") : store.removeItem(hintKey(profileId))));
export const hasLocalPasskey = (profileId) => storage((store) => store.getItem(hintKey(profileId)) === "1") === true;
export const anyLocalPasskey = () => storage((store) => Object.keys(store).some((key) => key.startsWith(`noyau:passkey:${location.host}:`))) === true;
export const offerDismissed = (profileId) => storage((store) => store.getItem(offerKey(profileId)) === "1") === true;
export const dismissOffer = (profileId) => storage((store) => store.setItem(offerKey(profileId), "1"));

async function post(path, body) {
  const response = await fetch(path, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || "Connexion impossible."), { status: response.status, ...data });
  return data;
}

// Préparer le défi avant le geste : Safari n'ouvre Face ID que si l'appel suit directement le toucher.
export const prepareLogin = (profileId) => post("/api/auth/passkey/options", profileId ? { profileId } : {});

export function cancelledByUser(error) { return error?.name === "NotAllowedError" || error?.name === "AbortError" || /cancel|annul|not allowed/i.test(error?.message || ""); }

export async function loginWithPasskey(prepared) {
  const response = await startAuthentication({ optionsJSON: prepared.options });
  const result = await post("/api/auth/passkey/session", { challengeId: prepared.challengeId, response });
  storage((store) => {
    store.setItem("noyau:profile", result.profile.id);
  });
  rememberSessionToken(result.token);
  rememberPasskey(result.profile.id);
  return result;
}

export const prepareRegistration = (api, password) => api("/api/auth/passkeys/options", { method: "POST", body: JSON.stringify(password ? { password } : {}) });

export async function registerPasskey(api, profileId, prepared, name = currentDeviceName()) {
  const response = await startRegistration({ optionsJSON: prepared.options });
  const saved = await api("/api/auth/passkeys", { method: "POST", body: JSON.stringify({ challengeId: prepared.challengeId, response, name }) });
  rememberPasskey(profileId);
  return saved;
}
