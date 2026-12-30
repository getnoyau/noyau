// SPDX-License-Identifier: AGPL-3.0-only
import { Capacitor, CapacitorCookies, registerPlugin } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { isNative, nativeServer } from "./native-mobile.js";
import { rememberSessionToken, sessionToken } from "./session-token.js";
import { BiometricClient } from "./biometric-client.js";
import { biometricSensor } from "./biometric-errors.js";
import { tr } from "./i18n.js";

const vault = registerPlugin("BiometricVault");
const key = (scope) => `noyau:biometric:${scope}`;
const metadata = {
  async get(scope) { const { value } = await Preferences.get({ key: key(scope) }); return value ? JSON.parse(value) : null; },
  async set(scope, record) { await Preferences.set({ key: key(scope), value: JSON.stringify(record) }); window.dispatchEvent(new Event("noyau:biometric-changed")); },
  async remove(scope) { await Preferences.remove({ key: key(scope) }); window.dispatchEvent(new Event("noyau:biometric-changed")); },
};
async function request(path, options = {}) {
  const token = sessionToken(localStorage, isNative);
  const response = await fetch(path, { ...options, credentials: "include", headers: { "content-type": "application/json", "X-Noyau-Profile": localStorage.getItem("noyau:profile") || "", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(6000) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || tr("common.error2", response.status)), { status: response.status, serverCode: result.code });
  return result;
}
function saveSession(result) {
  if (result?.token) {
    try {
      rememberSessionToken(result.token, localStorage, isNative);
      if (result.profile?.id) localStorage.setItem("noyau:profile", result.profile.id);
    } catch { /* storage is optional */ }
  }
}
async function requestBiometric(path, options) {
  const result = await request(path, options);
  if (path === "/api/auth/biometric/session") saveSession(result);
  return result;
}
// System dialog texts, in the app language (plugins keep a French fallback).
const prompts = () => ({
  enroll: { title: tr("native.turnUnlocking"), reason: tr("native.confirmTurnNoyauUnlockingDevice"), cancel: tr("common.cancel") },
  unlock: { title: tr("native.unlockNoyau"), reason: tr("native.confirmOpenNoyau"), cancel: tr("common.cancel") },
});
export function biometricClient(profileId = localStorage.getItem("noyau:profile") || "") {
  return new BiometricClient({ server: nativeServer(), profileId, vault, metadata, request: requestBiometric, prompts: prompts() });
}
// Real device sensor: { available, kind, reason, label }.
export async function biometricSensorStatus() {
  if (!isNative) return { available: false, kind: "biometric", reason: "UNAVAILABLE" };
  const status = await vault.status();
  return { ...status, kind: biometricSensor(status).kind };
}
export async function biometricStatus(profileId) {
  if (!isNative) return { available: false, native: false, kind: "biometric", label: biometricSensor("biometric").name, enabled: false };
  const status = await biometricSensorStatus(); const record = await biometricClient(profileId).record();
  return { ...status, label: biometricSensor(status).name, native: true, enabled: Boolean(record), record };
}
export async function enableBiometric(profileId, password) {
  const status = await biometricStatus(profileId);
  if (!status.available) throw Object.assign(new Error("Biometrics unavailable."), { code: status.reason || "UNAVAILABLE" });
  return biometricClient(profileId).enroll({ password, platform: Capacitor.getPlatform(), kind: status.kind, label: `${status.label} · ${Capacitor.getPlatform()}` });
}
export async function disableBiometric(profileId) { return isNative && nativeServer() && profileId ? biometricClient(profileId).disable() : { revoked: true }; }
async function signOut() {
  await fetch("/api/logout", { method: "POST", credentials: "include", signal: AbortSignal.timeout(3000) }).catch(() => {});
  await CapacitorCookies.deleteCookie({ url: nativeServer(), key: "noyau_session" }).catch(() => {}); localStorage.removeItem("noyau:profile");
}
// Reauthenticate the locked profile without removing its device credential.
export async function biometricPasswordLogin(profileId, password) {
  if (!profileId || !password) throw Object.assign(new Error("Missing password or profile."), { code: "WRONG_PASSWORD" });
  const result = await request("/api/auth", { method: "POST", body: JSON.stringify({ identifier: profileId, password, remember: true }) });
  if (result?.status === "approval") throw Object.assign(new Error("This device needs an approval."), { code: "APPROVAL_NEEDED" });
  if (result?.profile?.id !== profileId) throw Object.assign(new Error("Unexpected login profile."), { code: "WRONG_PASSWORD" });
  saveSession(result);
}
// Disabling: vault wiped, device revoked, then sign in again with the password.
export async function biometricPasswordFallback() {
  const profileId = localStorage.getItem("noyau:profile"); if (profileId) await disableBiometric(profileId);
  await signOut();
}
