// SPDX-License-Identifier: AGPL-3.0-only
// Devices that already signed in to a profile. Each has its own numbered entry, which can be withdrawn; the cookie only proves
// that a browser holds that number. A known device has its own failure counter, so a stranger cannot lock the owner out.
import crypto from "node:crypto";
import { parseCookies } from "./cookies.js";
import { describeAgent, maskAddress } from "./login-sessions.js";
import { SessionStore } from "./session-store.js";

const KNOWN_DEVICE_COOKIE = "noyau_device";
const MAX_PROFILES = 8;
const MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
const DAY_MS = 86_400_000;
const LEGACY_LIFETIME_MS = 30 * DAY_MS;
const MAX_DEVICES_PER_PROFILE = 200;
export const YOUNG_DEVICE_MS = DAY_MS;
const DEVICE_ID = /^[a-f0-9]{32}$/;
export const FIRST_METHODS = new Set(["setup", "signup", "invite"]);
const LEGACY_END = "legacy-end";
const legacyVoid = (profileId) => `legacy-void:${profileId}`;

const mac = (label, secret) => crypto.createHmac("sha256", String(secret)).update(label).digest("base64url").slice(0, 32);
const same = (left, right) => { const a = Buffer.from(String(left)); const b = Buffer.from(String(right)); return a.length === b.length && crypto.timingSafeEqual(a, b); };

export class KnownDevices {
  constructor({ file, secret, now = () => Date.now() }) {
    this.store = new SessionStore(file);
    Object.assign(this, { secret, now });
  }

  async load() {
    await this.store.load();
    // Cookies from before numbered entries carry no number: they are accepted for a while, unless their account voided them.
    if (!this.store.get(LEGACY_END)) await this.store.set(LEGACY_END, { at: this.now() + LEGACY_LIFETIME_MS });
  }

  entry(profileId, id) { return `${Buffer.from(String(profileId)).toString("base64url")}.${id}.${mac(`known-device:2:${profileId}:${id}`, this.secret)}`; }
  isLegacyAccepted(profileId) { return this.now() < (this.store.get(LEGACY_END)?.at || 0) && !this.store.get(legacyVoid(profileId)); }

  /** Profiles this browser is known for: profile id -> device id, null for a cookie from before numbered entries. */
  read(request) {
    const found = new Map();
    const value = String(parseCookies(request.headers?.cookie || "")[KNOWN_DEVICE_COOKIE] || "");
    for (const item of value.split("~").filter(Boolean).slice(0, MAX_PROFILES)) {
      const parts = item.split(".");
      const profileId = Buffer.from(parts[0] || "", "base64url").toString();
      if (!profileId) continue;
      if (parts.length === 2 && same(mac(`known-device:${profileId}`, this.secret), parts[1])) {
        if (this.isLegacyAccepted(profileId) && !found.has(profileId)) found.set(profileId, null);
      } else if (parts.length === 3 && DEVICE_ID.test(parts[1]) && same(mac(`known-device:2:${profileId}:${parts[1]}`, this.secret), parts[2]) && this.get(profileId, parts[1])) found.set(profileId, parts[1]);
    }
    return found;
  }

  isKnown(request, profileId) { return Boolean(profileId) && this.read(request).has(profileId); }
  get(profileId, id) { const device = DEVICE_ID.test(String(id || "")) ? this.store.get(id) : null; return device?.profileId === profileId ? { id, ...device } : null; }
  list(profileId) { return Object.entries(this.store.all()).filter(([id, device]) => DEVICE_ID.test(id) && device.profileId === profileId).map(([id, device]) => ({ id, ...device })).sort((a, b) => b.lastSeenAt - a.lastSeenAt); }

  /** The device behind this sign-in, numbered now if it was not. `isNew` is false for one that was already known. */
  async enter(request, profileId, { method = "", address = "", device = "", approvedBy = null, deviceId = null, trustLegacy = true } = {}) {
    const known = this.read(request);
    const at = this.now();
    const current = this.get(profileId, deviceId) || this.get(profileId, known.get(profileId));
    if (current) {
      const { id, ...value } = current;
      await this.store.set(id, { ...value, lastSeenAt: at });
      return { device: { ...current, lastSeenAt: at }, isNew: false };
    }
    const own = this.list(profileId);
    for (const old of own.slice(MAX_DEVICES_PER_PROFILE - 1)) await this.store.remove(old.id);
    const isLegacy = trustLegacy && known.has(profileId);
    const id = crypto.randomBytes(16).toString("hex");
    const value = {
      profileId, name: String(device || "").slice(0, 60) || describeAgent(request.headers?.["user-agent"]), address: maskAddress(address), method, createdAt: at, lastSeenAt: at,
      // Not young: known before numbered entries, or the one its account was made on.
      youngUntil: isLegacy || FIRST_METHODS.has(method) && !own.length ? 0 : at + YOUNG_DEVICE_MS, ...(approvedBy ? { approvedBy } : {}),
    };
    await this.store.set(id, value);
    return { device: { id, ...value }, isNew: !isLegacy };
  }

  /** A session opened before numbered entries: its device was already accepted. */
  async adopt(request, profileId, session) {
    const id = crypto.randomBytes(16).toString("hex");
    const value = { profileId, name: session.device || describeAgent(request.headers?.["user-agent"]), address: session.address || "", method: session.method || "", createdAt: session.createdAt || this.now(), lastSeenAt: this.now(), youngUntil: 0 };
    await this.store.set(id, value);
    return { id, ...value };
  }

  isYoung(profileId, id) { return (this.get(profileId, id)?.youngUntil || 0) > this.now(); }

  // Appended, never set: the session cookie is written on the same response.
  remember(request, response, profileId, id) {
    const known = this.read(request);
    known.delete(profileId);
    const legacy = (other) => `${Buffer.from(other).toString("base64url")}.${mac(`known-device:${other}`, this.secret)}`;
    const kept = [...known].slice(0, MAX_PROFILES - 1).map(([other, device]) => (device ? this.entry(other, device) : legacy(other)));
    response.append("Set-Cookie", `${KNOWN_DEVICE_COOKIE}=${[this.entry(profileId, id), ...kept].join("~")}; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=${MAX_AGE_SECONDS}; Secure`);
  }
  carries(request, profileId, id) { return this.read(request).get(profileId) === id; }

  // Throttle key for one identifier: a known device never shares the bucket strangers can fill.
  throttleKey(request, identifier, profileId) { return this.isKnown(request, profileId) ? `id:${identifier}:known` : `id:${identifier}`; }

  /** Cookies without a number cannot be told apart: all those of the account go together. */
  async voidLegacy(profileId) { await this.store.set(legacyVoid(profileId), { at: this.now() }); }

  async forget(profileId, id) { if (this.get(profileId, id)) await this.store.remove(id); }
  async forgetProfile(profileId, { except = null } = {}) {
    await this.voidLegacy(profileId);
    for (const device of this.list(profileId)) if (device.id !== except) await this.store.remove(device.id);
  }

  /** This device and every one let in from it, however many steps away. */
  descendants(profileId, id) {
    const all = this.list(profileId);
    const found = new Set([id]);
    for (let size = 0; size !== found.size;) { size = found.size; for (const device of all) if (found.has(device.approvedBy)) found.add(device.id); }
    return [...found];
  }
}
