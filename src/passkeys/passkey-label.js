// SPDX-License-Identifier: AGPL-3.0-only
// Nom du geste système selon l'appareil : le navigateur ne dit pas si un iPhone a Face ID ou Touch ID.
export function passkeyDevice(userAgent = "", maxTouchPoints = 0) {
  const ua = String(userAgent);
  if (/iPhone|iPod/.test(ua)) return "iphone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return "ipad";
  if (/Android/.test(ua)) return "android";
  if (/Macintosh|Mac OS X/.test(ua)) return "mac";
  if (/Windows/.test(ua)) return "windows";
  return "other";
}

const LABELS = { iphone: "Face ID / Touch ID", ipad: "Face ID / Touch ID", mac: "Touch ID", android: "empreinte", windows: "Windows Hello", other: "clé d’accès" };
const DEVICE_NAMES = { iphone: "iPhone", ipad: "iPad", mac: "Mac", android: "Android", windows: "PC Windows", other: "Ordinateur" };

export const passkeyLabel = (device) => LABELS[device] || LABELS.other;
export const passkeyDeviceName = (device) => DEVICE_NAMES[device] || DEVICE_NAMES.other;

// WebAuthn refuse les adresses IP comme RP id et exige un contexte sécurisé (HTTPS ou localhost).
export function passkeyHostUsable(hostname = "", secureContext = false) {
  const host = String(hostname);
  if (!secureContext || !host) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) return false;
  return true;
}
