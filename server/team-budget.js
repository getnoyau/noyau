// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const MAX_SOURCES = 200;
const REMIND_MS = 2 * 60_000;

// Plafond d'une équipe = part de la limite hebdo de chaque compte que ses agents ont consommée depuis leur lancement.
// Mesure inconnue: on prévient, on n'arrête rien sur une supposition.
export class TeamBudgetService {
  constructor({ file, store, measure, interrupt, submit, notify = async () => {}, isWorking = async () => false, now = () => Date.now(), log = console }) {
    Object.assign(this, { file, store, measure, interrupt, submit, notify, isWorking, now, log });
    this.teams = {};
    this.timer = null; this.running = null;
  }

  async load() {
    this.teams = await fs.readFile(this.file, "utf8").then((text) => JSON.parse(text)?.teams || {}, () => ({}));
  }

  async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    await fs.writeFile(temporary, JSON.stringify({ teams: this.teams }, null, 2), { mode: 0o600 });
    await fs.rename(temporary, this.file);
  }

  static validCap(value) {
    if (value === null || value === undefined || value === "") return null;
    const cap = Math.round(Number(value) * 10) / 10;
    if (!Number.isFinite(cap) || cap < 0.5 || cap > 100) throw new Error("Plafond invalide : entre 0,5 et 100 % de la limite hebdo.");
    return cap;
  }

  async create({ topic, projectId = null, members, capPercent = null, profileId = null }) {
    const cap = TeamBudgetService.validCap(capPercent);
    const id = `team-${crypto.randomBytes(6).toString("hex")}`;
    this.teams[id] = { id, topic: String(topic).slice(0, 200), projectId, profileId, members: members.map((member) => ({ agentId: member.id, name: member.name })), capPercent: cap, state: "active", sources: { claude: [], codex: [] }, measure: null, createdAt: new Date(this.now()).toISOString() };
    await this.save();
    return this.teams[id];
  }

  list({ profileId = null, projectId = null } = {}) {
    return Object.values(this.teams).filter((team) => (!profileId || !team.profileId || team.profileId === profileId) && (!projectId || team.projectId === projectId)).map(({ sources: _sources, reminded: _reminded, ...team }) => team).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async update(id, { capPercent, state }, profileId = null) {
    const team = this.teams[id];
    if (!team || (profileId && team.profileId && team.profileId !== profileId)) throw Object.assign(new Error("Équipe introuvable."), { status: 404 });
    if (capPercent !== undefined) team.capPercent = TeamBudgetService.validCap(capPercent);
    if (state !== undefined) {
      if (!["active", "closed"].includes(state)) throw new Error("État d'équipe invalide.");
      team.state = state;
    }
    // Plafond relevé ou retiré: l'équipe reprend sans attendre la mesure suivante.
    if (team.state === "capped" && (!team.capPercent || (team.measure?.percent ?? 0) < team.capPercent)) team.state = "active";
    if (team.state !== "capped") delete team.reminded;
    await this.save();
    return team;
  }

  // Un agent change de conversation (compte, reprise à neuf): ses anciennes conversations restent comptées.
  memberEntry(agentId) {
    for (const [id, entry] of Object.entries(this.store.all())) if (id === agentId || entry?.agentId === agentId || (entry?.agentAliases || []).includes(agentId)) return [id, entry];
    return [null, null];
  }

  collect(team) {
    const live = [];
    for (const member of team.members) {
      const [id, entry] = this.memberEntry(member.agentId);
      if (!entry) continue;
      live.push({ id, entry, member });
      const transcript = entry.assistant === "claude" && entry.transcriptPath ? String(entry.transcriptPath) : null;
      const thread = entry.assistant === "codex" && entry.threadId ? String(entry.threadId) : null;
      if (transcript && !team.sources.claude.includes(transcript)) team.sources.claude = [...team.sources.claude, transcript].slice(-MAX_SOURCES);
      if (thread && !team.sources.codex.includes(thread)) team.sources.codex = [...team.sources.codex, thread].slice(-MAX_SOURCES);
    }
    return live;
  }

  start(interval = 60_000) {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick().catch((error) => this.log.warn?.(`[équipes] ${error.message}`)); }, interval);
    this.timer.unref?.();
  }

  tick() {
    if (!this.running) this.running = this.run().finally(() => { this.running = null; });
    return this.running;
  }

  async run() {
    let changed = false;
    for (const team of Object.values(this.teams)) {
      if (team.state === "closed" || !team.capPercent) continue;
      const live = this.collect(team);
      const measure = await this.measure(team.sources, Date.parse(team.createdAt) || 0).catch((error) => ({ status: "unmeasurable", reason: error.message }));
      team.measure = { ...measure, at: new Date(this.now()).toISOString() };
      changed = true;
      if (measure.status !== "ok") continue;
      if (measure.percent < team.capPercent) { if (team.state === "capped") { team.state = "active"; delete team.reminded; } continue; }
      if (team.state !== "capped") {
        team.state = "capped";
        team.reminded = {};
        await this.notify(team, `Équipe « ${team.topic.slice(0, 60)} » : plafond atteint`, `${measure.percent} % consommés sur ${team.capPercent} % autorisés. Ses agents sont arrêtés ; relève le plafond pour les laisser continuer.`).catch(() => {});
      }
      await this.enforce(team, live);
    }
    if (changed) await this.save();
  }

  // Interrompt le tour en cours et prévient l'agent; un agent relancé par un message est de nouveau arrêté.
  async enforce(team, live) {
    team.reminded ||= {};
    for (const { id, member } of live) {
      if (!await this.isWorking(id).catch(() => false)) continue;
      if (this.now() - (team.reminded[member.agentId] || 0) < REMIND_MS) continue;
      const warned = Boolean(team.reminded[member.agentId]);
      team.reminded[member.agentId] = this.now();
      await this.interrupt(id).catch(() => {});
      // Prévenu une seule fois: un second message relancerait un tour à son tour interrompu.
      if (!warned) await this.submit(id, `Noyau : le plafond de dépense de ton équipe (« ${team.topic.slice(0, 80)} », ${team.capPercent} % de la limite hebdo) est atteint. Arrête-toi ici, sans lancer d'autre outil : écris seulement où tu en es et ce qu'il reste à faire.`).catch(() => {});
      this.log.info?.(`[équipes] ${team.id}: ${member.name} arrêté, plafond atteint`);
    }
  }
}

// Somme par compte puis par moteur: un pourcentage n'a de sens que rapporté à la limite d'un seul compte.
export function combineMeasures(parts) {
  const ok = parts.filter((part) => part.status === "ok");
  if (!parts.length) return { status: "ok", percent: 0, parts: [] };
  if (!ok.length) return { status: "unmeasurable", reason: parts[0].reason || "pending", parts };
  const top = ok.reduce((best, part) => part.percent > best.percent ? part : best);
  return { status: "ok", percent: top.percent, account: top.account || null, provider: top.provider, partial: ok.length < parts.length, parts };
}
