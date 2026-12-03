// SPDX-License-Identifier: AGPL-3.0-only
export class SessionChangeHub {
  constructor({ read, active = () => true, interval = 5000, schedule = setInterval, cancel = clearInterval, onError = () => {} } = {}) {
    Object.assign(this, { read, active, interval, schedule, cancel, onError });
    this.groups = new Map();
  }

  add(profileId, socket) {
    let group = this.groups.get(profileId);
    if (!group) {
      group = { clients: new Set(), snapshot: null, reading: false, timer: null };
      this.groups.set(profileId, group);
      group.timer = this.schedule(() => { void this.poll(profileId, group); }, this.interval);
      group.timer?.unref?.();
    }
    group.clients.add(socket);
    socket.on("close", () => {
      group.clients.delete(socket);
      if (!group.clients.size && this.groups.get(profileId) === group) {
        this.cancel(group.timer);
        this.groups.delete(profileId);
      }
    });
    if (group.snapshot !== null) this.send(socket, "ready");
    else void this.poll(profileId, group);
  }

  send(socket, type) {
    try { if (socket.readyState === 1) socket.send(JSON.stringify({ type })); } catch { socket.terminate(); }
  }

  async poll(profileId, group) {
    if (group.reading || this.groups.get(profileId) !== group) return;
    if (!this.active(profileId)) { for (const socket of group.clients) socket.close(4403, "access revoked"); return; }
    group.reading = true;
    try {
      const next = JSON.stringify(await this.read(profileId));
      if (this.groups.get(profileId) !== group) return;
      const type = group.snapshot === null ? "ready" : group.snapshot !== next ? "changed" : null;
      group.snapshot = next;
      if (type) for (const socket of group.clients) this.send(socket, type);
    } catch (error) {
      this.onError(error);
      for (const socket of group.clients) socket.close(1011, "session updates unavailable");
    } finally { group.reading = false; }
  }
}
