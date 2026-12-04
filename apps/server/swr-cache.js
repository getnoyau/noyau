// SPDX-License-Identifier: AGPL-3.0-only
// Heavy reads (sensors, tmux, transcripts): served from the last result while a single computation
// runs in the background. Under heavy load, otherwise, each reading holds one of the browser's 6 connections for 5 to 30 s
// and the conversation waits behind it.
export class SwrCache {
  constructor({ now = () => Date.now() } = {}) { this.now = now; this.entries = new Map(); this.generation = 0; }

  // Below fresh, reuse the value; beyond maxStale, wait for a refresh instead of serving stale data.
  async get(key, compute, { fresh = 2000, maxStale = 60_000 } = {}) {
    const entry = this.entries.get(key);
    const age = entry?.at != null ? this.now() - entry.at : Infinity;
    if (entry?.ok && age < fresh) return entry.value;
    const running = entry?.running || this.start(key, compute);
    if (entry?.ok && age < maxStale) { running.catch(() => {}); return entry.value; }
    return running;
  }

  start(key, compute) {
    const generation = this.generation;
    const previous = this.entries.get(key);
    const running = Promise.resolve().then(compute).then((value) => {
      if (generation === this.generation) this.entries.set(key, { ok: true, value, at: this.now() });
      else this.entries.delete(key);
      return value;
    }, (error) => {
      const current = this.entries.get(key);
      if (current?.running === running) { if (current.ok) delete current.running; else this.entries.delete(key); }
      throw error;
    });
    this.entries.set(key, { ...(previous || {}), running });
    return running;
  }

  // After an action (creation, stop, setting): nothing stale is served any more.
  clear() { this.generation += 1; this.entries.clear(); }
}
