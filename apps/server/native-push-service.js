// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http2 from "node:http2";
import { APNS_ADDRESSES, askApple } from "./apns-request.js";
import { SessionStore } from "./session-store.js";

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
// Logs name a device by a short hash of its id, never by its push token.
export const deviceRef = (deviceId) => typeof deviceId === "string" && deviceId ? crypto.createHash("sha256").update(deviceId).digest("hex").slice(0, 8) : "?";
const log = (message) => console.info(`[push] ${message}`);
export class NativePushService {
  constructor({ file, fcmFile = process.env.NOYAU_FCM_SERVICE_ACCOUNT, apnsFile = process.env.NOYAU_APNS_KEY_FILE, apnsKeyId = process.env.NOYAU_APNS_KEY_ID, apnsTeamId = process.env.NOYAU_APNS_TEAM_ID, apnsTopic = "com.getnoyau.app", apnsSandbox = process.env.NOYAU_APNS_SANDBOX === "1", fetchImpl = fetch, relay = null, connect = http2.connect, apnsTimeoutMs = 10_000 }) {
    // relay: Noyau Connect (pushAvailable/push), used when the machine has no keys of its own for the platform.
    Object.assign(this, { fcmFile, apnsFile, apnsKeyId, apnsTeamId, apnsTopic, apnsSandbox, fetchImpl, relay, connect, apnsTimeoutMs }); this.store = new SessionStore(file); this.queue = Promise.resolve();
  }
  async load() { await this.store.load(); if (this.fcmFile) this.fcm = JSON.parse(await fs.readFile(this.fcmFile, "utf8")); if (this.apnsFile) this.apnsKey = await fs.readFile(this.apnsFile, "utf8"); }
  localStatus() { return { android: Boolean(this.fcm?.private_key && this.fcm?.client_email && this.fcm?.project_id), ios: Boolean(this.apnsKey && this.apnsKeyId && this.apnsTeamId) }; }
  status() { const local = this.localStatus(); return { android: local.android || Boolean(this.relay?.pushAvailable("android")), ios: local.ios || Boolean(this.relay?.pushAvailable("ios")) }; }
  // Why each platform can or cannot send: local keys, relay online, relay not paired, relay paired but offline or without push, nothing.
  sources() {
    const local = this.localStatus(); const relay = this.relay?.status?.();
    const source = (platform) => local[platform] ? "local" : this.relay?.pushAvailable(platform) ? "relay" : !this.relay ? "none" : relay && !relay.paired ? "unpaired" : "offline";
    return { android: source("android"), ios: source("ios") };
  }
  async subscribe(profileId, { platform, token, deviceId }) {
    if (!["android", "ios"].includes(platform) || !this.status()[platform]) { log(`registration refused for ${String(platform).slice(0, 10)} device ${deviceRef(deviceId)} (profile ${profileId}): ${["android", "ios"].includes(platform) ? this.sources()[platform] : "unknown platform"}`); throw new Error("Native push not configured: Firebase/FCM or Apple APNs required."); }
    if (typeof token !== "string" || token.length < 20 || token.length > 4096 || !/^[a-zA-Z0-9_:.\-]+$/.test(token) || platform === "ios" && !/^[a-fA-F0-9]{64,200}$/.test(token) || typeof deviceId !== "string" || !/^[a-zA-Z0-9_-]{8,100}$/.test(deviceId)) { log(`registration refused for ${platform} device ${deviceRef(deviceId)} (profile ${profileId}): invalid token or device id`); throw new Error("Invalid push device."); }
    const write = this.queue.catch(() => {}).then(async () => {
      const entries = Object.entries(this.store.all()).map(([id, devices]) => [id, devices.filter((device) => device.token !== token && !(id === profileId && device.deviceId === deviceId))]);
      const current = entries.find(([id]) => id === profileId)?.[1] || []; 
      // Apple's address goes with the token: kept when the same one is registered again.
      const apnsEnvironment = platform === "ios" ? Object.values(this.store.all()).flat().find((device) => device.token === token)?.apnsEnvironment : null;
      current.push({ platform, token, deviceId, updatedAt: new Date().toISOString(), ...(apnsEnvironment ? { apnsEnvironment } : {}) });
      await this.store.setMany([...entries.filter(([id]) => id !== profileId), [profileId, current.slice(-20)]]);
    }); this.queue = write; await write;
    log(`${platform} device ${deviceRef(deviceId)} registered for profile ${profileId} via ${this.sources()[platform]}`);
  }
  devices(profileId, deviceId) { return (this.store.get(profileId) || []).filter((device) => !deviceId || device.deviceId === deviceId); }
  async unsubscribe(profileId, deviceId) {
    if (typeof deviceId !== "string") throw new Error("Invalid push device.");
    let removed = 0; const write = this.queue.catch(() => {}).then(() => { const devices = this.devices(profileId); const kept = devices.filter((device) => device.deviceId !== deviceId); removed = devices.length - kept.length; return this.store.set(profileId, kept); }); this.queue = write; await write;
    log(`device ${deviceRef(deviceId)} unregistered for profile ${profileId} (${removed} removed)`);
  }
  async removeProfile(profileId) {
    const write = this.queue.catch(() => {}).then(() => this.store.remove(profileId)); this.queue = write; await write;
  }
  async fcmToken() {
    if (this.access?.expiresAt > Date.now() + 60000) return this.access.token;
    const now = Math.floor(Date.now() / 1000); const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: this.fcm.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
    const jwt = `${unsigned}.${crypto.sign("RSA-SHA256", Buffer.from(unsigned), this.fcm.private_key).toString("base64url")}`;
    const response = await this.fetchImpl("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }), signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`FCM authentication refused (${response.status}).`);
    const result = await response.json(); if (!result.access_token) throw new Error("Missing FCM token."); this.access = { token: result.access_token, expiresAt: Date.now() + Math.min(result.expires_in || 3600, 3600) * 1000 }; return this.access.token;
  }
  apnsToken() { const now = Math.floor(Date.now() / 1000); if (this.apnsJwt?.at > now - 3000) return this.apnsJwt.token; const unsigned = `${encode({ alg: "ES256", kid: this.apnsKeyId })}.${encode({ iss: this.apnsTeamId, iat: now })}`; const token = `${unsigned}.${crypto.sign("sha256", Buffer.from(unsigned), { key: this.apnsKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`; this.apnsJwt = { at: now, token }; return token; }
  async sendOne(device, payload) {
    if (!this.localStatus()[device.platform]) {
      if (!this.relay?.pushAvailable(device.platform)) throw new Error("Native push unavailable: neither local keys nor Noyau Connect online.");
      const [result] = await this.relay.push([device], payload);
      if (result?.ok) return true; if (result?.unregistered) { device.deadReason = "unregistered by Apple/Google"; return false; }
      // The relay binds each phone to the account that registered it first: drop it here instead of retrying forever.
      if (result?.error === "foreign") { device.deadReason = "registered to another account on the relay"; return false; }
      throw new Error(`Noyau Connect: ${result?.error || "send refused"}.`);
    }
    const data = { url: String(payload.url || "/"), sessionId: String(payload.sessionId || ""), view: String(payload.view || ""), kind: ["waiting", "done"].includes(payload.kind) ? payload.kind : "" };
    if (device.platform === "android") {
      const response = await this.fetchImpl(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.fcm.project_id)}/messages:send`, { method: "POST", headers: { authorization: `Bearer ${await this.fcmToken()}`, "content-type": "application/json" }, body: JSON.stringify({ message: { token: device.token, notification: { title: String(payload.title || "Noyau").slice(0, 150), body: String(payload.body || "New activity").slice(0, 1000) }, data, android: { priority: "high" } } }), signal: AbortSignal.timeout(10000) });
      if (!response.ok) { const result = await response.json().catch(() => ({})); if (result.error?.details?.some((item) => item.errorCode === "UNREGISTERED")) { device.deadReason = "unregistered by Google"; return false; } throw new Error(`FCM send refused (${response.status}).`); } return true;
    }
    return this.sendToApple(device, JSON.stringify({ aps: { alert: { title: String(payload.title || "Noyau").slice(0, 150), body: String(payload.body || "New activity").slice(0, 1000) }, sound: "default" }, ...data }));
  }
  // A development build of the app is only known at Apple's sandbox address, the others only in production. The second one is
  // asked after a definite "unknown token" and nothing else: after a timeout, the notification may already have been accepted.
  async sendToApple(device, body) {
    const first = device.apnsEnvironment || (this.apnsSandbox ? "sandbox" : "production");
    for (const environment of [first, first === "sandbox" ? "production" : "sandbox"]) {
      const { status, reason } = await askApple({ connect: this.connect, address: APNS_ADDRESSES[environment], token: device.token, authorization: this.apnsToken(), topic: this.apnsTopic, body, timeoutMs: this.apnsTimeoutMs });
      if (status === 200) { if (environment !== first) await this.rememberEnvironment(device, environment); return true; }
      if (status === 410) { device.deadReason = "unregistered by Apple"; return false; }
      if (status !== 400 || reason !== "BadDeviceToken") throw new Error(`APNs send refused (${status || "unknown"}${reason ? ` ${reason}` : ""}).`);
    }
    device.deadReason = "unknown to Apple in production and sandbox (BadDeviceToken)";
    return false;
  }
  // The notification is delivered: a failed write only means asking both addresses again next time.
  async rememberEnvironment({ token, deviceId }, apnsEnvironment) {
    let isNew = false;
    const write = this.queue.catch(() => {}).then(async () => {
      for (const [profileId, devices] of Object.entries(this.store.all())) if (devices.some((device) => device.token === token && device.apnsEnvironment !== apnsEnvironment)) {
        await this.store.set(profileId, devices.map((device) => device.token === token ? { ...device, apnsEnvironment } : device));
        isNew = true;
      }
    }); this.queue = write;
    await write.then(() => { if (isNew) log(`ios device ${deviceRef(deviceId)} is reached at Apple's ${apnsEnvironment} address`); }, (error) => console.warn(`[push] Apple's address for ios device ${deviceRef(deviceId)} not saved: ${String(error?.code || "write failed")}`));
  }
  async send(payload, profileId, deviceId) {
    if (!profileId) return 0; const devices = this.devices(profileId, deviceId).map((device) => ({ ...device })); const results = await Promise.allSettled(devices.map((device) => this.sendOne(device, payload))); const deadDevices = devices.filter((_device, index) => results[index].status === "fulfilled" && results[index].value === false); const dead = new Set(deadDevices.map((device) => device.token));
    devices.forEach((device, index) => { if (results[index].status === "rejected") console.warn(`[push] send to ${device.platform} device ${deviceRef(device.deviceId)} (profile ${profileId}) failed: ${String(results[index].reason?.message || results[index].reason).slice(0, 200)}`); });
    for (const device of deadDevices) console.warn(`[push] ${device.platform} device ${deviceRef(device.deviceId)} removed for profile ${profileId}: ${device.deadReason || "token rejected"}`);
    if (dead.size) { const write = this.queue.catch(() => {}).then(() => this.store.set(profileId, this.devices(profileId).filter((device) => !dead.has(device.token)))); this.queue = write; await write; }
    const count = results.filter((result) => result.status === "fulfilled" && result.value).length; if (!count && results.some((result) => result.status === "rejected")) throw results.find((result) => result.status === "rejected").reason; return count;
  }
}

// "Notifications without content": Apple, Google and the relay only carry a generic line; the link still opens the right place.
function contentFreePayload(payload = {}) {
  const { title, body, image, icon, ...rest } = payload;
  return { ...rest, title: "Noyau", body: "New activity" };
}

// The in-app feed entry for an alert held back from the phones: agent alerts keep their session so the toast can act on it.
export function heldNotice(payload = {}) {
  const sessionId = typeof payload.sessionId === "string" && payload.sessionId ? payload.sessionId : null;
  const target = sessionId ? { kind: "session", id: sessionId, state: payload.kind || "update", ...(payload.ask ? { ask: payload.ask } : {}) } : null;
  return { kind: sessionId ? "agent" : "info", title: payload.title || "Noyau", body: payload.body || "", url: typeof payload.url === "string" ? payload.url : "/", target, group: sessionId ? `agent:${sessionId}` : payload.tag || null };
}

export class NotificationGateway {
  // activeDevice(profileId): the attended screen, if any; onHeld(payload, profileId): shows an alert held for that screen in its in-app feed.
  constructor(web, native, background = null, { contentFree = () => false, activeDevice = () => null, onHeld = null, muted = () => false } = {}) { Object.assign(this, { web, native, background, contentFree, activeDevice, onHeld, muted }); }
  publicKey() { return this.web.publicKey(); }
  subscribe(...args) { return this.web.subscribe(...args); }
  unsubscribe(...args) { return this.web.unsubscribe(...args); }
  reachable(profileId, deviceId) { return Boolean(this.web.devices(profileId, deviceId).length || this.native.devices(profileId, deviceId).length || this.background?.devices(profileId, deviceId).length); }
  // One rule for every alert: an attended screen gets it alone. A screen push cannot reach (PC tab, desktop app)
  // keeps the phones quiet and shows it in-app instead. everywhere: alerts that must reach every device (pairing codes, tests).
  // inFeed: the caller already put it in the in-app feed.
  async send(payload, profileId = null, activeDeviceId = null, { everywhere = false, inFeed = false } = {}) {
    // A restored copy stays silent on other devices until the person turns outgoing actions on; a test or a pairing code still goes.
    if (!everywhere && this.muted()) return 0;
    // ignoreInUse: a page showing Noyau may be hidden behind the one an agent put in front.
    const { ignoreInUse = false, ...message } = payload;
    const active = everywhere || ignoreInUse ? null : activeDeviceId || this.activeDevice(profileId);
    if (active && !this.reachable(profileId, active)) {
      console.info(`[push] held for profile ${profileId}: device ${deviceRef(active)} is in use and shows it in-app`);
      if (!inFeed) await Promise.resolve(this.onHeld?.(message, profileId)).catch(() => {});
      return 0;
    }
    const args = [this.contentFree(profileId) ? contentFreePayload(message) : message, profileId, active];
    const results = await Promise.allSettled([this.web.send(...args), this.native.send(...args), ...(this.background ? [this.background.send(...args)] : [])]);
    const count = results.reduce((sum, result) => sum + (result.status === "fulfilled" ? result.value : 0), 0);
    if (!count && results.some((result) => result.status === "rejected")) throw results.find((result) => result.status === "rejected").reason;
    return count;
  }
}

// A client-reported error may echo a token or an address: keep 160 characters with long hex/base64 runs and URLs masked.
export function scrubPushMessage(message) {
  return String(message ?? "").replace(/https?:\/\/\S+/g, "<url>").replace(/[A-Za-z0-9_:+/=.\-]{32,}/g, "<redacted>").replace(/[\r\n\t]+/g, " ").slice(0, 160) || "-";
}
