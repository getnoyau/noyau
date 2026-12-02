// SPDX-License-Identifier: AGPL-3.0-only
// A device that already signed in to a profile gets its own failure counter, so a stranger cannot lock the owner out by identifier.
import crypto from "node:crypto";
import { parseCookies } from "./cookies.js";

export const KNOWN_DEVICE_COOKIE = "noyau_device";
const MAX_PROFILES = 8;
const MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

const sign = (profileId, secret) => crypto.createHmac("sha256", String(secret)).update(`known-device:${profileId}`).digest("base64url").slice(0, 32);
const entry = (profileId, secret) => `${Buffer.from(String(profileId)).toString("base64url")}.${sign(profileId, secret)}`;

function entries(request) {
  return String(parseCookies(request.headers?.cookie || "")[KNOWN_DEVICE_COOKIE] || "").split("~").filter(Boolean).slice(0, MAX_PROFILES);
}

export function knownDeviceProfiles(request, secret) {
  const profiles = new Set();
  for (const item of entries(request)) {
    const [encoded, mac] = item.split(".");
    if (!encoded || !mac) continue;
    let profileId;
    try { profileId = Buffer.from(encoded, "base64url").toString(); } catch { continue; }
    const expected = Buffer.from(sign(profileId, secret)); const given = Buffer.from(mac);
    if (expected.length === given.length && crypto.timingSafeEqual(expected, given)) profiles.add(profileId);
  }
  return profiles;
}

// Appended, never set: the session cookie is written on the same response.
export function rememberKnownDevice(request, response, profileId, secret) {
  if (!profileId) return;
  const kept = [...knownDeviceProfiles(request, secret)].filter((id) => id !== profileId).slice(0, MAX_PROFILES - 1);
  const value = [profileId, ...kept].map((id) => entry(id, secret)).join("~");
  response.append("Set-Cookie", `${KNOWN_DEVICE_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=${MAX_AGE_SECONDS}; Secure`);
}

// Throttle key for one identifier: a known device never shares the bucket strangers can fill.
export function identifierThrottleKey(request, identifier, profileId, secret) {
  const base = `id:${identifier}`;
  return profileId && knownDeviceProfiles(request, secret).has(profileId) ? `${base}:known` : base;
}
