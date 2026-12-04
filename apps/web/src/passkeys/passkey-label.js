// SPDX-License-Identifier: AGPL-3.0-only
// System gesture name per device: the browser does not say whether an iPhone has Face ID or Touch ID.
export function passkeyDevice(userAgent = "", maxTouchPoints = 0) {
  const ua = String(userAgent);
  if (/iPhone|iPod/.test(ua)) return "iphone";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return "ipad";
  if (/Android/.test(ua)) return "android";
  if (/Macintosh|Mac OS X/.test(ua)) return "mac";
  if (/Windows/.test(ua)) return "windows";
  return "other";
}

const LABELS = { iphone: "Face ID / Touch ID", ipad: "Face ID / Touch ID", mac: "Touch ID", android: "fingerprint", windows: "Windows Hello", other: "passkey" };
const DEVICE_NAMES = { iphone: "iPhone", ipad: "iPad", mac: "Mac", android: "Android", windows: "Windows PC", other: "Computer" };

export const passkeyLabel = (device) => LABELS[device] || LABELS.other;
export const passkeyDeviceName = (device) => DEVICE_NAMES[device] || DEVICE_NAMES.other;

// WebAuthn rejects IP addresses as RP id and requires a secure context (HTTPS or localhost).
export function passkeyHostUsable(hostname = "", secureContext = false) {
  const host = String(hostname);
  if (!secureContext || !host) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) return false;
  return true;
}
