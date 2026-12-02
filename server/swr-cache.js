// SPDX-License-Identifier: AGPL-3.0-only
// Lectures lourdes (capteurs, tmux, transcripts): servies depuis le dernier résultat pendant qu'un seul calcul
// tourne en fond. Sous forte charge, sinon, chaque relevé occupe une des 6 connexions du navigateur 5 à 30 s
// et la conversation attend derrière.
export class SwrCache {
  constructor({ now = () => Date.now() } = {}) { this.now = now; this.entries = new Map(); this.generation = 0; }

  // fresh: âge sous lequel on ne recalcule pas; maxStale: au-delà, on attend le calcul plutôt que servir du vieux.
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

  // Après une action (création, arrêt, réglage): plus rien de périmé n'est servi.
  clear() { this.generation += 1; this.entries.clear(); }
}
