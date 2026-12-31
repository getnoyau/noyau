// SPDX-License-Identifier: AGPL-3.0-only
import { publicError } from "./http-error.js";
// Automatic compaction by Noyau, the same for all engines: only between two turns, never during work.
import { cyclesOwnContext } from "./autonomy.js";
import { boundSource } from "./context-autofresh.js";
import { optimizeCommand } from "./context-advice.js";

const MIN = 60_000;
// Off on a fresh install: every engine keeps its own recommended compaction until an admin forces a threshold.
export const CONTEXT_COMPACT_DEFAULTS = { enabled: false, thresholdTokens: 200_000 };
const LIMITS = { min: 50_000, max: 2_000_000 };
// idleMs: gives the agent time to continue or receive the next input. activeWithinMs: a dormant agent costs nothing, compacting it would.
// spacingMs: a compaction costs a turn; never several agents together.
const AUTO_COMPACT_POLICY = { tickMs: MIN, idleMs: MIN, activeWithinMs: 2 * 60 * MIN, spacingMs: 3 * MIN, startupMs: MIN };
const ENGINES = new Set(["claude", "codex", "antigravity"]);
// Without a new model call, the measure does not move: retrying would be pointless.
const SAME_MEASURE_RATIO = 1.02;

export function sanitizeContextCompact(input, previous = CONTEXT_COMPACT_DEFAULTS) {
  const enabled = input?.enabled === undefined ? previous.enabled : Boolean(input.enabled);
  const value = input?.thresholdTokens === undefined ? previous.thresholdTokens : Math.round(Number(input.thresholdTokens));
  if (!Number.isFinite(value) || value < LIMITS.min || value > LIMITS.max) throw publicError("compact-threshold-invalid", `Invalid compaction threshold: use between ${LIMITS.min} and ${LIMITS.max} tokens.`);
  return { enabled, thresholdTokens: value };
}

// Text still in the terminal input field: /compact would be appended to it.
// Claude frames its field with two rules: only what is between them is a draft, not a command already sent above.
export function terminalDraft(pane) {
  // Dimmed text (ESC[2m) = Claude suggestion, never typed by anyone.
  const lines = String(pane || "").replace(/\x1b\[2m[^\x1b]*/g, "").replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").split("\n").filter((line) => line.trim()).slice(-12);
  const rules = lines.map((line, index) => /^\s*─{2,}/.test(line) ? index : -1).filter((index) => index >= 0);
  const prompt = (line) => /^\s*[❯›>]\s+\S/.test(line) && !/ask codex to do anything|\sauto mode: .*\(shift\+tab to cycle\)\s*$/i.test(line);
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
    this.timer = setInterval(() => { void this.tick().catch((error) => this.log.warn?.(`[auto-compact] ${error.message}`)); }, this.policy.tickMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick() {
    // A stuck check (unresponsive terminal) must not stop the compaction of all agents.
    if (this.running && this.now() - this.runningSince < 5 * MIN) return this.running;
    this.runningSince = this.now();
    const run = (async () => {
      const sessions = await this.list();
      this.checked = sessions.length;
      for (const session of sessions) {
        const outcome = await this.check(session).catch((error) => { this.log.warn?.(`[auto-compact] ${session.id}: ${error.message}`); return `error: ${error.message}`; });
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
    if (!boundSource(entry)) return "conversation not identified";
    // A mission agent already restarts fresh every cycle.
    if (cyclesOwnContext(entry.autonomy)) return "autonomous mission: starts fresh each cycle";
    const limit = this.threshold(entry);
    if (!limit) return "automatic compaction disabled";
    const usage = await this.measure(session, entry);
    const used = Number(usage?.usedTokens);
    this.measured.set(id, Number.isFinite(used) ? used : null);
    // Claude always marks its measure "estimated" though it comes from the transcript; a screen reading has no usedTokens.
    if (!Number.isFinite(used) || used <= 0 || used < limit) return false;
    const now = this.now();
    const quiet = now - Number(usage.lastActivityMs);
    if (!Number.isFinite(quiet) || quiet < this.policy.idleMs) return "recent activity";
    if (quiet > this.policy.activeWithinMs) return "idle for over 2 hours: Claude will compact it on its next turn";
    if (now - this.lastAt < this.policy.spacingMs) return "another agent's context was just compacted";
    const latest = this.store.get(id);
    if (!latest || latest.contextTransition || latest.migrationState === "summarizing") return "handover in progress";
    if (now - (Date.parse(latest.restoredAt || "") || 0) < this.policy.startupMs) return "just restarted";
    const before = Number(latest.autoCompactState?.before);
    if (Number.isFinite(before) && used <= before * SAME_MEASURE_RATIO) return "already compacted; context has not changed since";
    if (await this.blocker(id, latest)) return "agent busy, at its quota limit or waiting for input";
    if (terminalDraft(await this.pane(id))) return "draft in the input field";
    this.lastAt = now;
    // Written before sending: a server restart cannot replay it.
    const at = new Date(now).toISOString();
    await this.store.set(id, { ...latest, autoCompactState: { before: used, lastAt: at }, contextEvents: [...(latest.contextEvents || []), { kind: "compact", auto: true, at, tokens: used }].slice(-50) });
    await this.submit(id, optimizeCommand(latest.assistant, "compact"));
    this.log.info?.(`[auto-compact] ${latest.name || id}: ${used} tokens, threshold ${limit}`);
    return true;
  }
}
