// SPDX-License-Identifier: AGPL-3.0-only
// Login sessions: each token carries a session id; removing it from here logs the device out, even if the token is still signed.
import crypto from "node:crypto";
import { HOURLY, swallow } from "./observability.js";

export const SHORT_SESSION_MS = 12 * 3_600_000;
export const REMEMBER_SESSION_MS = 30 * 86_400_000;
const TOUCH_EVERY_MS = 60_000;
// A script that reconnects in a loop does not grow the file endlessly: beyond the cap, the least recent session goes.
export const MAX_SESSIONS_PER_PROFILE = 100;
const SESSION_ID = /^[a-f0-9]{32}$/;

// "Firefox · Linux" rather than the full string: enough to recognize a device, nothing more.
export function describeAgent(userAgent = "") {
  const ua = String(userAgent);
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /NoyauApp|Capacitor/i.test(ua) ? "Noyau app" : ua ? "Browser" : "Unknown";
  const system = /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return system ? `${browser} · ${system}` : browser;
}

// Truncated address (last octet masked): the admin sees where a session comes from without keeping a precise IP log.
export function maskAddress(address = "") {
  const clean = String(address).replace(/^::ffff:/, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(clean)) return clean.replace(/\.\d+$/, ".x");
  if (clean.includes(":")) return `${clean.split(":").slice(0, 3).join(":")}:…`;
  return clean || "unknown";
}

export class LoginSessions {
  constructor({ store, now = () => Date.now() }) {
    this.store = store;
    this.now = now;
    this.touched = new Map();
    /** Set by the server: closes what the signed-out devices still have open. */
    this.onRevoke = () => {};
  }

  async create(profileId, { remember = false, userAgent = "", address = "", method = "password", ttlMs = null, device = "", deviceId = null } = {}) {
    await this.prune();
    const id = crypto.randomBytes(16).toString("hex");
    const at = this.now();
    const entry = { profileId, createdAt: at, lastSeenAt: at, expiresAt: at + (ttlMs || (remember ? REMEMBER_SESSION_MS : SHORT_SESSION_MS)), remember: Boolean(remember), device: String(device || "").slice(0, 60) || describeAgent(userAgent), address: maskAddress(address), method, ...(deviceId ? { deviceId } : {}) };
    await this.store.set(id, entry);
    // After the write: simultaneous logins all see the sessions and do not exceed the cap.
    const own = Object.entries(this.store.all()).filter(([key, value]) => value.profileId === profileId && key !== id)
      .sort(([, a], [, b]) => (a.lastSeenAt || 0) - (b.lastSeenAt || 0));
    for (const [oldId] of own.slice(0, Math.max(0, own.length - MAX_SESSIONS_PER_PROFILE + 1))) await this.revoke(oldId);
    return { id, ...entry };
  }

  // Valid session for this profile; activity is recorded at most once a minute. touch false: an open connection is not activity.
  check(id, profileId, { touch = true } = {}) {
    if (!SESSION_ID.test(String(id || ""))) return null;
    const entry = this.store.get(id);
    if (!entry || entry.profileId !== profileId || entry.expiresAt <= this.now()) return null;
    const at = this.now();
    if (touch && at - (this.touched.get(id) || entry.lastSeenAt || 0) > TOUCH_EVERY_MS) {
      this.touched.set(id, at);
      this.store.set(id, { ...entry, lastSeenAt: at }).catch(swallow("login-sessions.last-seen", { repeatMs: HOURLY }));
    }
    return { id, ...entry };
  }

  get(id) { return SESSION_ID.test(String(id || "")) ? this.store.get(id) || null : null; }
  async setDevice(id, deviceId) { const entry = this.get(id); if (entry) await this.store.set(id, { ...entry, deviceId }); }

  list(profileId = null) {
    const at = this.now();
    return Object.entries(this.store.all())
      .filter(([, entry]) => entry.expiresAt > at && (!profileId || entry.profileId === profileId))
      .map(([id, entry]) => ({ id, ...entry }))
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }

  async revoke(id) {
    if (!this.store.get(id)) return false;
    await this.store.remove(id);
    this.touched.delete(id);
    this.onRevoke();
    return true;
  }

  // All of an account's sessions, except possibly the one the request comes from. Returns the number removed.
  async revokeProfile(profileId, { except = null } = {}) {
    let count = 0;
    for (const [id, entry] of Object.entries(this.store.all())) {
      if (entry.profileId !== profileId || id === except) continue;
      await this.store.remove(id);
      this.touched.delete(id);
      count += 1;
    }
    if (count) this.onRevoke();
    return count;
  }

  async prune() {
    const at = this.now();
    for (const [id, entry] of Object.entries(this.store.all())) if (entry.expiresAt <= at) { await this.store.remove(id); this.touched.delete(id); }
  }
}
