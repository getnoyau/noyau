// SPDX-License-Identifier: AGPL-3.0-only
// A screen counts as attended while it is visible, still pinging and touched recently.
// An attended screen owns the alerts: other devices stay quiet until it is hidden, closed or idle.
export const IDLE_MS = 3 * 60_000;

export class DevicePresence {
  constructor({ now = () => Date.now(), ttl = 45000, idle = IDLE_MS } = {}) { this.now = now; this.ttl = ttl; this.idle = idle; this.devices = new Map(); }
  // idleMs: time since the last input on that screen; clients that do not report it count as just used.
  update(profileId, deviceId, sessionId, visible, idleMs = 0) {
    if (!deviceId || !profileId) return;
    const key = `${profileId}\0${deviceId}`;
    if (!visible) { this.devices.delete(key); return; }
    const at = this.now(); const idle = Number.isFinite(idleMs) && idleMs > 0 ? Math.min(idleMs, this.idle * 10) : 0;
    this.devices.set(key, { at, inputAt: at - idle, sessionId, profileId, deviceId });
  }
  list(profileId) {
    const now = this.now();
    for (const [id, item] of this.devices) if (now - item.at > this.ttl) this.devices.delete(id);
    return [...this.devices.values()].filter((item) => item.profileId === profileId).sort((a, b) => b.inputAt - a.inputAt);
  }
  attended(profileId) { const now = this.now(); return this.list(profileId).filter((item) => now - item.inputAt <= this.idle); }
  watching(profileId, sessionId) { return Boolean(sessionId && this.attended(profileId).some((item) => item.sessionId === sessionId)); }
  active(profileId) { return this.attended(profileId)[0]?.deviceId || null; }
}
