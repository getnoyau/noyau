// SPDX-License-Identifier: AGPL-3.0-only
import { HOURLY, swallow } from "./observability.js";

// An agent that exits by itself (exit, /exit, crash) must go away for good.
// Only sessions seen alive in this process are purged: after a reboot,
// no session has been seen, so automatic restore stays intact.
// Several sessions falling at once = tmux server lost, not voluntary exits:
// nothing is purged and automatic restore relaunches the agents.
export class SessionReaper {
  constructor({ tmux, store, archiveService = null, isMigrating = () => false, graceMs = 20_000, massLossThreshold = 3, now = () => Date.now(), onReap = () => {}, onMassLoss = () => {}, onCoreLost = () => {} }) {
    this.tmux = tmux;
    this.store = store;
    this.archiveService = archiveService;
    this.isMigrating = isMigrating;
    this.graceMs = graceMs;
    this.now = now;
    this.onReap = onReap;
    this.massLossThreshold = massLossThreshold;
    this.onMassLoss = onMassLoss;
    this.onCoreLost = onCoreLost;
    this.seen = new Set();
    this.missingSince = new Map();
    this.timer = null;
    // True once tmux was told to outlive its last session: only then does a missing server mean a crash.
    this.isServerKept = false;
  }

  // One agent alone on a server that crashed: same loss as several agents falling at once.
  async hasLostServer() {
    if (!this.isServerKept || !await this.tmux.isServerGone().catch(() => false)) return false;
    this.isServerKept = false;
    return true;
  }

  isProtected(entry) {
    // A fallen autonomous agent is relaunched by its loop, as long as the loop has not given up.
    const keptAlive = entry.autonomy?.enabled && !entry.autonomy.paused && !entry.autonomy.keepAliveExhausted;
    return Boolean(entry.migrationState === "summarizing" || entry.permissionRestartPending || keptAlive);
  }

  async tick() {
    let live;
    try {
      live = await this.tmux.list();
    } catch {
      return [];
    }
    const liveIds = new Set(live.map((session) => session.id));
    for (const id of liveIds) {
      this.seen.add(id);
      this.missingSince.delete(id);
    }
    // No record any more: closed on purpose. Several agents archived in a row are not a lost server.
    for (const id of [...this.seen]) if (!liveIds.has(id) && !this.store.get(id)) this.forget(id);
    const missing = [...this.seen].filter((id) => !liveIds.has(id));
    const vanished = missing.filter((id) => !this.missingSince.has(id));
    if (liveIds.size && !this.isServerKept) this.isServerKept = await Promise.resolve(this.tmux.keepServer?.()).then(Boolean, () => false);
    // Asked again on each tick of the grace period: a server that is going down can still answer the first time.
    const isLoneLoss = missing.length > 0 && liveIds.size === 0 && await this.hasLostServer();
    if (vanished.length >= this.massLossThreshold || (vanished.length > 1 && liveIds.size === 0) || isLoneLoss) {
      this.isServerKept = false;
      const lost = isLoneLoss ? missing : vanished;
      for (const id of lost) this.forget(id);
      await Promise.resolve(this.onMassLoss(lost)).catch(() => {});
      return [];
    }
    const reaped = [];
    for (const id of [...this.seen]) {
      if (liveIds.has(id)) continue;
      const entry = this.store.get(id);
      if (!entry) continue;
      // Permission switch or restart in progress: the session is coming back, touch nothing.
      if (this.isMigrating(id) || this.isProtected(entry)) continue;
      const since = this.missingSince.get(id);
      if (!since) {
        this.missingSince.set(id, this.now());
        continue;
      }
      if (this.now() - since < this.graceMs) continue;
      // The core agent is never archived: a crash or an OOM kill relaunches it in place.
      if (entry.core) {
        this.forget(id);
        await Promise.resolve(this.onCoreLost(id, entry)).catch(() => {});
        continue;
      }
      // No CLI was running (asleep, or it never started): only its screen is gone. It is put back, never archived.
      const isIdle = Boolean(entry.hibernatedAt || entry.launchError);
      if (!entry.stopRequestedAt && (isIdle || this.tmux.failedToStart?.(id, since))) {
        this.forget(id);
        await Promise.resolve(isIdle ? this.tmux.putBackScreen?.(id) : this.tmux.keepFailedLaunch?.(id, entry.assistant, `${entry.assistant} exited right after it started`))
          .catch(swallow("reaper.keep", { repeatMs: HOURLY }));
        continue;
      }
      if (this.archiveService) {
        const isArchived = await this.archiveService.archive(id, entry, { reason: "reaped" }).then(() => true, (error) => {
          swallow("reaper.archive", { repeatMs: HOURLY })(error);
          return false;
        });
        // Disk full, folder not writable: the agent stays listed and its archive is tried again after another grace period.
        if (!isArchived) {
          this.missingSince.set(id, this.now());
          continue;
        }
      }
      this.forget(id);
      await this.store.remove(id);
      this.onReap(id, entry);
      reaped.push(id);
    }
    return reaped;
  }

  forget(id) {
    this.seen.delete(id);
    this.missingSince.delete(id);
  }

  start(interval = 10_000) {
    this.stop();
    this.timer = setInterval(() => { this.tick().catch(() => {}); }, interval);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
