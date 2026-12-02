// SPDX-License-Identifier: AGPL-3.0-only
// Compactage automatique par Noyau, le même pour tous les moteurs: seulement entre deux tours, jamais pendant un travail.
import { missionActive } from "./autonomy.js";
import { boundSource } from "./context-autofresh.js";
import { optimizeCommand } from "./context-advice.js";

const MIN = 60_000;
// Off on a fresh install: every engine keeps its own recommended compaction until an admin forces a threshold.
export const CONTEXT_COMPACT_DEFAULTS = { enabled: false, thresholdTokens: 200_000 };
const LIMITS = { min: 50_000, max: 2_000_000 };
// idleMs: laisse à l'agent le temps d'enchaîner ou de recevoir la suite. activeWithinMs: un agent dormant ne coûte rien, le compacter si.
// spacingMs: un compactage coûte un tour; jamais plusieurs agents ensemble.
export const AUTO_COMPACT_POLICY = { tickMs: MIN, idleMs: MIN, activeWithinMs: 2 * 60 * MIN, spacingMs: 3 * MIN, startupMs: MIN };
const ENGINES = new Set(["claude", "codex", "antigravity"]);
// Sans nouvel appel au modèle, la mesure ne bouge pas: retenter ne servirait à rien.
const SAME_MEASURE_RATIO = 1.02;

export function sanitizeContextCompact(input, previous = CONTEXT_COMPACT_DEFAULTS) {
  const enabled = input?.enabled === undefined ? previous.enabled : Boolean(input.enabled);
  const value = input?.thresholdTokens === undefined ? previous.thresholdTokens : Math.round(Number(input.thresholdTokens));
  if (!Number.isFinite(value) || value < LIMITS.min || value > LIMITS.max) throw new Error(`Seuil de compactage invalide : entre ${LIMITS.min} et ${LIMITS.max} jetons.`);
  return { enabled, thresholdTokens: value };
}

// Texte encore dans le champ de saisie du terminal: /compact s'y collerait.
// Claude encadre son champ de deux filets: seul ce qui est entre eux est un brouillon, pas une commande déjà envoyée au-dessus.
export function terminalDraft(pane) {
  // Texte estompé (ESC[2m) = suggestion de Claude, jamais tapée par quelqu'un.
  const lines = String(pane || "").replace(/\x1b\[2m[^\x1b]*/g, "").replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").split("\n").filter((line) => line.trim()).slice(-12);
  const rules = lines.map((line, index) => /^\s*─{2,}/.test(line) ? index : -1).filter((index) => index >= 0);
  const prompt = (line) => /^\s*[❯›>]\s+\S/.test(line) && !/ask codex to do anything/i.test(line);
  if (rules.length >= 2) {
    const composer = lines.slice(rules.at(-2) + 1, rules.at(-1));
    return composer.some(prompt) || (composer.length > 1 && composer.slice(1).some((line) => line.trim()));
  }
  const last = [...lines].reverse().find((line) => /^\s*[❯›>]/.test(line));
  return Boolean(last && prompt(last));
}

export class ContextAutoCompact {
  constructor({ store, list, config, measure, blocker, pane, submit, log = console, now = () => Date.now(), policy = AUTO_COMPACT_POLICY }) {
    Object.assign(this, { store, list, config, measure, blocker, pane, submit, log, now, policy });
    this.timer = null;
    this.running = null;
    this.lastAt = 0;
    this.skipped = new Map();
    this.measured = new Map();
    this.lastTickAt = null;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick().catch((error) => this.log.warn?.(`[compactage auto] ${error.message}`)); }, this.policy.tickMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick() {
    // Une vérification figée (terminal qui ne répond plus) ne doit pas arrêter le compactage de tous les agents.
    if (this.running && this.now() - this.runningSince < 5 * MIN) return this.running;
    this.runningSince = this.now();
    const run = (async () => {
      const sessions = await this.list();
      this.checked = sessions.length;
      for (const session of sessions) {
        const outcome = await this.check(session).catch((error) => { this.log.warn?.(`[compactage auto] ${session.id}: ${error.message}`); return `erreur : ${error.message}`; });
        if (typeof outcome === "string") this.skipped.set(session.id, { reason: outcome, at: new Date(this.now()).toISOString() });
        else if (outcome) this.skipped.delete(session.id);
      }
      this.lastTickAt = new Date(this.now()).toISOString();
    })().finally(() => { if (this.running === run) this.running = null; });
    this.running = run;
    return run;
  }

  status() {
    return { lastTickAt: this.lastTickAt, skipped: Object.fromEntries(this.skipped), measured: Object.fromEntries(this.measured), checked: this.checked || 0 };
  }

  threshold(entry) {
    const own = Number(entry.autoCompactTokens);
    if (Number.isFinite(own) && own > 0) return own;
    const config = this.config();
    return config.enabled ? config.thresholdTokens : null;
  }

  async check(session) {
    const { id } = session;
    const entry = this.store.get(id);
    if (!entry || !ENGINES.has(entry.assistant)) return false;
    if (!boundSource(entry)) return "conversation non identifiée";
    // Un agent de mission repart déjà à neuf à chaque cycle.
    if (entry.autonomy?.enabled && missionActive(entry.autonomy)) return "mission autonome : repart à neuf à chaque cycle";
    const limit = this.threshold(entry);
    if (!limit) return "compactage automatique désactivé";
    const usage = await this.measure(session, entry);
    const used = Number(usage?.usedTokens);
    this.measured.set(id, Number.isFinite(used) ? used : null);
    // Claude marque toujours sa mesure "estimated" alors qu'elle vient du transcript; une lecture d'écran n'a pas de usedTokens.
    if (!Number.isFinite(used) || used <= 0 || used < limit) return false;
    const now = this.now();
    const quiet = now - Number(usage.lastActivityMs);
    if (!Number.isFinite(quiet) || quiet < this.policy.idleMs) return "activité récente";
    if (quiet > this.policy.activeWithinMs) return "au repos depuis plus de 2 h : compacté par Claude à son prochain tour";
    if (now - this.lastAt < this.policy.spacingMs) return "un autre agent vient d'être compacté";
    const latest = this.store.get(id);
    if (!latest || latest.contextTransition || latest.migrationState === "summarizing") return "passation en cours";
    if (now - (Date.parse(latest.restoredAt || "") || 0) < this.policy.startupMs) return "vient de redémarrer";
    const before = Number(latest.autoCompactState?.before);
    if (Number.isFinite(before) && used <= before * SAME_MEASURE_RATIO) return "déjà compacté, contexte inchangé depuis";
    if (await this.blocker(id, latest)) return "agent occupé, en limite de quota ou saisie en attente";
    if (terminalDraft(await this.pane(id))) return "brouillon dans le champ de saisie";
    this.lastAt = now;
    // Écrit avant l'envoi: un redémarrage du serveur ne peut pas le rejouer.
    const at = new Date(now).toISOString();
    await this.store.set(id, { ...latest, autoCompactState: { before: used, lastAt: at }, contextEvents: [...(latest.contextEvents || []), { kind: "compact", auto: true, at, tokens: used }].slice(-50) });
    await this.submit(id, optimizeCommand(latest.assistant, "compact"));
    this.log.info?.(`[compactage auto] ${latest.name || id}: ${used} jetons, seuil ${limit}`);
    return true;
  }
}
