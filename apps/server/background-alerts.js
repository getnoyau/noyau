// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { writeJsonAtomic } from "./json-file.js";

const hash = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");
const DAY = 86_400_000;

// iPhone without an APNs key: the server keeps the alerts, the app fetches them itself in the background.
export class BackgroundAlertService {
  constructor({ file = null, isActive = () => true, now = () => Date.now(), retentionMs = 7 * DAY, deviceTtlMs = 30 * DAY, maxItems = 200, randomToken = () => crypto.randomBytes(32).toString("base64url") } = {}) {
    Object.assign(this, { file, isActive, now, retentionMs, deviceTtlMs, maxItems, randomToken });
    this.state = { seq: 0, devices: {}, items: [] };
    this.queue = Promise.resolve();
  }

  async load() {
    if (!this.file) return;
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.state = { seq: Number(parsed.seq) || 0, devices: parsed.devices || {}, items: Array.isArray(parsed.items) ? parsed.items : [] };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }

  persist() {
    if (!this.file) return Promise.resolve();
    const write = this.queue.catch(() => {}).then(async () => {
      await writeJsonAtomic(this.file, this.state, { space: 0 });
    });
    this.queue = write;
    return write;
  }

  prune() {
    const now = this.now();
    this.state.items = this.state.items.filter((item) => now - item.at < this.retentionMs).slice(-this.maxItems);
    for (const [key, device] of Object.entries(this.state.devices)) if (now - device.lastSeenAt > this.deviceTtlMs) delete this.state.devices[key];
  }

  entries(profileId) { return Object.values(this.state.devices).filter((device) => device.profileId === profileId); }

  devices(profileId, deviceId = null) { return this.entries(profileId).filter((device) => !deviceId || device.deviceId === deviceId); }

  async register(profileId, { deviceId, platform } = {}) {
    if (!profileId || typeof deviceId !== "string" || !/^[a-zA-Z0-9_-]{8,100}$/.test(deviceId)) throw new Error("Invalid device.");
    if (!["ios", "android"].includes(platform)) throw new Error("Invalid platform.");
    for (const [key, device] of Object.entries(this.state.devices)) if (device.deviceId === deviceId) delete this.state.devices[key];
    const token = this.randomToken();
    this.state.devices[hash(token)] = { profileId, deviceId, platform, createdAt: this.now(), lastSeenAt: this.now() };
    await this.persist();
    return { token, cursor: this.state.seq };
  }

  async unregister(profileId, deviceId) {
    for (const [key, device] of Object.entries(this.state.devices)) if (device.profileId === profileId && device.deviceId === deviceId) delete this.state.devices[key];
    await this.persist();
  }

  async removeProfile(profileId) {
    for (const [key, device] of Object.entries(this.state.devices)) if (device.profileId === profileId) delete this.state.devices[key];
    this.state.items = this.state.items.filter((item) => item.profileId !== profileId);
    await this.persist();
  }

  async send(payload, profileId, deviceId = null) {
    if (!profileId) return 0;
    const targets = this.devices(profileId, deviceId);
    if (!targets.length) return 0;
    this.prune();
    this.state.items.push({
      id: ++this.state.seq,
      at: this.now(),
      profileId,
      deviceId: deviceId || null,
      title: String(payload.title || "Noyau").slice(0, 150),
      body: String(payload.body || "New activity.").slice(0, 1000),
      tag: String(payload.tag || "").slice(0, 200),
      url: String(payload.url || "/").slice(0, 500),
    });
    await this.persist();
    return targets.length;
  }

  // The device token only grants access to its own alerts: never to the Noyau session.
  poll(token, after) {
    const device = token ? this.state.devices[hash(token)] : null;
    if (!device || !this.isActive(device.profileId)) return null;
    device.lastSeenAt = this.now();
    const cursor = Number.isSafeInteger(Number(after)) && Number(after) >= 0 ? Number(after) : 0;
    const items = this.state.items
      .filter((item) => item.id > cursor && item.profileId === device.profileId && (!item.deviceId || item.deviceId === device.deviceId))
      .map(({ id, title, body, tag, url }) => ({ id, title, body, tag, url }));
    return { items, cursor: this.state.seq };
  }
}
