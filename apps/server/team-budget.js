// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";

const MAX_SOURCES = 200;
const REMIND_MS = 2 * 60_000;

// A team's cap = share of each account's weekly limit that its agents have used since their launch.
// Report unknown usage; never stop a team based on a guess.
export class TeamBudgetService {
  constructor({ file, store, measure, interrupt, submit, notify = async () => {}, isWorking = async () => false, now = () => Date.now(), log = console }) {
    Object.assign(this, { file, store, measure, interrupt, submit, notify, isWorking, now, log });
    this.teams = {};
    this.timer = null; this.running = null;
  }

  async load({ onAside } = {}) {
    this.teams = (await readJsonFile(this.file, null, { log: this.log, onUnreadable: "aside", onAside }))?.teams || {};
  }

  async save() {
    await writeJsonAtomic(this.file, { teams: this.teams }, { newline: false });
  }

  static validCap(value) {
    if (value === null || value === undefined || value === "") return null;
    const cap = Math.round(Number(value) * 10) / 10;
    if (!Number.isFinite(cap) || cap < 0.5 || cap > 100) throw new Error("Invalid cap. Enter between 0.5% and 100% of the weekly limit.");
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
    if (!team || (profileId && team.profileId && team.profileId !== profileId)) throw Object.assign(new Error("Team not found."), { status: 404 });
    if (capPercent !== undefined) team.capPercent = TeamBudgetService.validCap(capPercent);
    if (state !== undefined) {
      if (!["active", "closed"].includes(state)) throw new Error("Invalid team status.");
      team.state = state;
    }
    // Cap raised or removed: the team resumes without waiting for the next measurement.
    if (team.state === "capped" && (!team.capPercent || (team.measure?.percent ?? 0) < team.capPercent)) team.state = "active";
    if (team.state !== "capped") delete team.reminded;
    await this.save();
    return team;
  }

  // An agent switches conversation (account, fresh restart): its former conversations still count.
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
    this.timer = setInterval(() => { void this.tick().catch((error) => this.log.warn?.(`[teams] ${error.message}`)); }, interval);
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
        await this.notify(team, `Team “${team.topic.slice(0, 60)}” reached its spending cap`, `Used ${measure.percent}% out of the allowed ${team.capPercent}%. The team's agents have stopped. Raise the cap to let them continue.`).catch(() => {});
      }
      await this.enforce(team, live);
    }
    if (changed) await this.save();
  }

  // Interrupts the current turn and warns the agent; an agent restarted by a message is stopped again.
  async enforce(team, live) {
    team.reminded ||= {};
    for (const { id, member } of live) {
      if (!await this.isWorking(id).catch(() => false)) continue;
      if (this.now() - (team.reminded[member.agentId] || 0) < REMIND_MS) continue;
      const warned = Boolean(team.reminded[member.agentId]);
      team.reminded[member.agentId] = this.now();
      await this.interrupt(id).catch(() => {});
      // Warned only once: a second message would start a turn that would in turn be interrupted.
      if (!warned) await this.submit(id, `Noyau: Your team “${team.topic.slice(0, 80)}” has reached its spending cap of ${team.capPercent}% of the weekly limit. Stop here and do not use any more tools. Write only what you have completed and what remains.`).catch(() => {});
      this.log.info?.(`[teams] ${team.id}: ${member.name} stopped: spending cap reached`);
    }
  }
}

// Summed per account then per engine: a percentage only makes sense against a single account's limit.
export function combineMeasures(parts) {
  const ok = parts.filter((part) => part.status === "ok");
  if (!parts.length) return { status: "ok", percent: 0, parts: [] };
  if (!ok.length) return { status: "unmeasurable", reason: parts[0].reason || "pending", parts };
  const top = ok.reduce((best, part) => part.percent > best.percent ? part : best);
  return { status: "ok", percent: top.percent, account: top.account || null, provider: top.provider, partial: ok.length < parts.length, parts };
}
