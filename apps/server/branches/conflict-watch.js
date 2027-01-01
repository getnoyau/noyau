// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Two agents whose unfinished branches contradict each other hear about it while both can still adapt, not when the
// second one is delivered. Once per pair, in their conversations, never to the person. Where the alerts do not help,
// they stop by themselves.
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { HOURLY, logEvent, swallow } from "../observability.js";
import { branchAuthor } from "./authors.js";
import { conflictBetween, conflictWithMain, hasLanded, readRepository } from "./repository.js";

const TICK_MS = 60_000;
/** A branch left alone for longer is not ongoing work. */
const WINDOW_MS = 3 * 24 * 60 * 60_000;
// The command that pushed may still be running, or may have run long before its branch was seen.
const AUTHOR_WAIT_MS = 10 * 60_000;
const COMMANDS_BACK_MS = 30 * 60_000;
const JUDGED_ALERTS = 20;
const MIN_USEFUL = JUDGED_ALERTS / 2;
const KEPT = 400;
const SHOWN_FILES = 5;

/** @typedef {import("./repository.js").Repository} Repository */
/** @typedef {import("./authors.js").Agent & { name: string, profileId: string | null, isReachable: boolean }} ProjectAgent isReachable: false when its person stopped it */
/** movedAtMs 0: there before Noyau looked. isOutdated: it no longer fits on the main branch. hadConflict: that happened at some point.
 * @typedef {{ sha: string, firstAtMs: number, movedAtMs: number, agent: string | null, authoredSha?: string, landedAtMs?: number, goneAtMs?: number, isOutdated?: boolean, hadConflict?: boolean }} Branch */
/** outcome real: the second one conflicted once the first was in. adapted: a branch changed after the alert, and both fit.
 * @typedef {{ branches: [string, string], shas: [string, string], agents: [string, string], files: string[], atMs: number, outcome?: "real" | "adapted" | "useless", settledAtMs?: number }} Alert */
/** @typedef {{ mainSha: string, branches: Record<string, Branch>, alerts: Alert[] }} RepositoryRecord */
/** @typedef {{ offAtMs?: number, repositories: Record<string, RepositoryRecord> }} ProjectRecord */
/** @typedef {{ branch: string, otherBranch: string, otherName: string, otherId: string | null, files: string[] }} Conflict */

/** What an agent reads, all its conflicts at once. @param {Conflict[]} conflicts */
export function conflictNotice(conflicts) {
  const list = conflicts.map(({ branch, otherBranch, otherName, otherId, files }) => {
    const more = files.length > SHOWN_FILES ? ` and ${files.length - SHOWN_FILES} more` : "";
    return `- Your branch ${branch} and ${otherBranch}, by ${otherName}${otherId ? ` (${otherId})` : ""}: ${files.slice(0, SHOWN_FILES).join(", ")}${more}`;
  });
  return `Noyau: unfinished work of two agents does not fit together. A trial merge conflicts, and nothing was changed.\n${list.join("\n")}\nWhichever is delivered second has to adapt. If that is yours, do it once the other is in; if both change the same thing, agree with that agent now. You will not be told again about the same two branches.`;
}

const isOpen = (/** @type {Branch | undefined} */ branch) => Boolean(branch && !branch.landedAtMs && !branch.goneAtMs);

/** Fewer than half of the last twenty were of use. @param {ProjectRecord} project */
export function isNoise(project) {
  const judged = Object.values(project.repositories).flatMap((repo) => repo.alerts).filter((alert) => alert.outcome).sort((a, b) => Number(a.settledAtMs) - Number(b.settledAtMs)).slice(-JUDGED_ALERTS);
  return judged.length === JUDGED_ALERTS && judged.filter((alert) => alert.outcome !== "useless").length < MIN_USEFUL;
}

export class ConflictWatch {
  /**
   * projects(): ids. agents(id): those of a project, without terminals or archived ones. callsOf: what an agent ran.
   * scoped(agent, task): runs task with the git rights of that agent's owner. tell(agentId, text): in its conversation.
   * @param {{ file: string, projects: () => string[], agents: (projectId: string) => ProjectAgent[], callsOf: (agent: any) => Promise<any[]>, scoped: <T>(agent: ProjectAgent, task: () => Promise<T>) => Promise<T>, tell: (agentId: string, text: string) => unknown, isPaused?: () => boolean, now?: () => number }} deps
   */
  constructor({ file, projects, agents, callsOf, scoped, tell, isPaused = () => false, now = () => Date.now() }) {
    this.file = file;
    this.deps = { projects, agents, callsOf, scoped, tell, isPaused };
    this.now = now;
    /** @type {Record<string, ProjectRecord> | null} */ this.records = null;
    this.saved = "";
    /** @type {Set<string>} */ this.unknown = new Set();
    /** @type {Promise<void> | null} */ this.running = null;
    /** @type {NodeJS.Timeout | null} */ this.timer = null;
  }

  tick() {
    this.running ||= this.#tick().finally(() => { this.running = null; });
    return this.running;
  }

  async #tick() {
    if (this.deps.isPaused()) return;
    if (!this.records) {
      this.records = /** @type {Record<string, ProjectRecord>} */ (await readJsonFile(this.file, {}));
      this.saved = JSON.stringify(this.records);
    }
    for (const id of this.deps.projects()) {
      const agents = this.deps.agents(id);
      // Alone, an agent contradicts nobody.
      if (agents.length < 2 && !this.records[id]) continue;
      await this.#checkProject(id, agents).catch(swallow("branch-conflicts.project", { repeatMs: HOURLY }));
    }
  }

  /** @param {string} id @param {ProjectAgent[]} agents */
  async #checkProject(id, agents) {
    const records = /** @type {Record<string, ProjectRecord>} */ (this.records);
    const project = records[id] || { repositories: {} };
    const seen = new Set();
    /** @type {Alert[]} */ const alerts = [];
    for (const agent of new Map([...agents].reverse().map((item) => [item.cwd, item])).values()) {
      await this.deps.scoped(agent, async () => {
        const repo = await readRepository(agent.cwd);
        if (!repo || seen.has(repo.key)) return;
        seen.add(repo.key);
        alerts.push(...await this.#checkRepository(project, repo, agents));
      }).catch(swallow("branch-conflicts.repository", { repeatMs: HOURLY }));
    }
    if (!seen.size) return;
    records[id] = project;
    if (!project.offAtMs && isNoise(project)) {
      project.offAtMs = this.now();
      logEvent("info", "branch_conflicts_off", { projectId: id });
    }
    // On disk before anyone is told: a restart in between says nothing rather than saying it twice.
    await this.#save();
    this.#tellAll(alerts, agents);
  }

  async #save() {
    const text = JSON.stringify(this.records);
    if (text === this.saved) return;
    await writeJsonAtomic(this.file, this.records);
    this.saved = text;
  }

  /** @param {ProjectRecord} project @param {Repository} repo @param {ProjectAgent[]} agents @returns {Promise<Alert[]>} */
  async #checkRepository(project, repo, agents) {
    const now = this.now();
    const isFirst = !project.repositories[repo.key];
    const record = project.repositories[repo.key] ||= { mainSha: repo.main.sha, branches: {}, alerts: [] };
    const hasMainMoved = record.mainSha !== repo.main.sha;
    record.mainSha = repo.main.sha;
    const tips = new Map(repo.tips.map((tip) => [tip.branch, tip]));
    for (const tip of repo.tips) {
      const known = record.branches[tip.branch];
      if (known ? known.sha === tip.sha && !known.goneAtMs : tip.atMs < now - WINDOW_MS) continue;
      record.branches[tip.branch] = { firstAtMs: tip.atMs, agent: null, hadConflict: false, ...known, sha: tip.sha, movedAtMs: isFirst ? 0 : now, landedAtMs: 0, goneAtMs: 0 };
    }
    const authored = await this.#findAuthors(record, repo, agents);
    for (const [name, branch] of Object.entries(record.branches)) {
      if (!isOpen(branch)) continue;
      const isGone = !tips.has(name);
      if (branch.agent && (isGone || hasMainMoved || authored.includes(name))) {
        if (await hasLanded(repo, branch.sha)) branch.landedAtMs = now;
        else if (!isGone) {
          branch.isOutdated = Boolean((await conflictWithMain(repo, branch.sha))?.length);
          branch.hadConflict ||= branch.isOutdated;
        }
      }
      if (isGone) branch.goneAtMs = now;
    }
    for (const alert of record.alerts) if (!alert.outcome) await this.#settle(alert, record, repo);
    const alerts = project.offAtMs ? [] : await this.#compare(authored, record, repo, agents);
    record.alerts = [...record.alerts, ...alerts].slice(-KEPT);
    this.#forgetOld(record);
    return alerts;
  }

  /** The branches that moved and whose agent is known. @param {RepositoryRecord} record @param {Repository} repo @param {ProjectAgent[]} agents */
  async #findAuthors(record, repo, agents) {
    const authored = [];
    for (const [name, branch] of Object.entries(record.branches)) {
      if (!isOpen(branch) || !branch.movedAtMs || branch.authoredSha === branch.sha || this.now() - branch.movedAtMs > AUTHOR_WAIT_MS) continue;
      const found = await branchAuthor({ branch: name, sha: branch.sha }, { agents, folders: repo.folders, root: repo.folders[0]?.path || repo.cwd, callsOf: this.deps.callsOf, sinceMs: branch.movedAtMs - COMMANDS_BACK_MS });
      if (!found && !branch.agent) continue;
      branch.agent = found || branch.agent;
      branch.authoredSha = branch.sha;
      authored.push(name);
    }
    return authored;
  }

  /** @param {string[]} moved @param {RepositoryRecord} record @param {Repository} repo @param {ProjectAgent[]} agents */
  async #compare(moved, record, repo, agents) {
    /** @type {Alert[]} */ const alerts = [];
    const canRead = (/** @type {string | null} */ id) => agents.some((agent) => agent.id === id && agent.isReachable);
    // An outdated branch has to be redone anyway, and often was, under another name.
    const isOngoing = (/** @type {Branch} */ branch) => isOpen(branch) && !branch.isOutdated && Boolean(branch.agent) && branch.authoredSha === branch.sha;
    for (const name of moved) {
      const branch = record.branches[name];
      if (!isOngoing(branch)) continue;
      for (const [otherName, other] of Object.entries(record.branches)) {
        if (otherName === name || !isOngoing(other) || other.agent === branch.agent || other.movedAtMs < this.now() - WINDOW_MS) continue;
        if (!canRead(branch.agent) && !canRead(other.agent)) continue;
        const pair = [name, otherName].sort();
        const agentPair = [branch.agent, other.agent].sort().join();
        const earlier = [...record.alerts, ...alerts].filter((alert) => [...alert.agents].sort().join() === agentPair);
        if (earlier.some((alert) => [...alert.branches].sort().join() === pair.join())) continue;
        const files = await conflictBetween(repo, branch.sha, other.sha);
        if (!files) this.#noteUnknown(repo.key);
        // The same two agents on the same files: work sent again under another branch name.
        if (!files?.length || earlier.some((alert) => alert.atMs > this.now() - WINDOW_MS && files.every((file) => alert.files.includes(file)))) continue;
        alerts.push({ branches: [name, otherName], shas: [branch.sha, other.sha], agents: [String(branch.agent), String(other.agent)], files, atMs: this.now() });
      }
    }
    return alerts;
  }

  /** Was it of use? @param {Alert} alert @param {RepositoryRecord} record @param {Repository} repo */
  async #settle(alert, record, repo) {
    const pair = alert.branches.map((name) => record.branches[name]);
    const hasChanged = pair.some((branch, index) => branch && branch.sha !== alert.shas[index]);
    const open = pair.filter(isOpen);
    const settle = (/** @type {NonNullable<Alert["outcome"]>} */ outcome) => Object.assign(alert, { outcome, settledAtMs: this.now() });
    if (open.length === 2) {
      if (hasChanged && !pair.some((branch) => branch.isOutdated) && (await conflictBetween(repo, pair[0].sha, pair[1].sha))?.length === 0) settle("adapted");
      else if (alert.atMs < this.now() - WINDOW_MS) settle("useless");
      return;
    }
    const hasOneLanded = pair.some((branch) => branch?.landedAtMs);
    if (hasOneLanded && open.length && (await conflictWithMain(repo, open[0].sha))?.some((file) => alert.files.includes(file))) settle("real");
    else settle(hasOneLanded && hasChanged ? "adapted" : "useless");
  }

  /** @param {Alert[]} alerts @param {ProjectAgent[]} agents */
  #tellAll(alerts, agents) {
    /** @type {Map<string, Conflict[]>} */ const byAgent = new Map();
    for (const { branches, agents: pair, files } of alerts) {
      logEvent("info", "branch_conflict", { branches, files: files.length });
      for (const index of [0, 1]) {
        const reader = agents.find((agent) => agent.id === pair[index] && agent.isReachable);
        if (!reader) continue;
        const other = agents.find((agent) => agent.id === pair[1 - index]);
        // In a shared project, another person's conversations stay theirs.
        const isNamed = other && other.profileId === reader.profileId;
        byAgent.set(reader.id, [...(byAgent.get(reader.id) || []), { branch: branches[index], otherBranch: branches[1 - index], otherName: isNamed ? `“${other.name}”` : "another agent", otherId: isNamed ? other.id : null, files }]);
      }
    }
    // Not awaited: an agent that is slow to take its message must not hold the next pass.
    for (const [id, conflicts] of byAgent) Promise.resolve().then(() => this.deps.tell(id, conflictNotice(conflicts))).catch(swallow("branch-conflicts.tell", { repeatMs: HOURLY }));
  }

  /** @param {string} key */
  #noteUnknown(key) {
    if (this.unknown.has(key)) return;
    this.unknown.add(key);
    logEvent("info", "branch_conflict_unknown", { reason: "git cannot merge without a folder here (older than 2.38, or no common history)" });
  }

  /** @param {RepositoryRecord} record */
  #forgetOld(record) {
    const past = this.now() - WINDOW_MS;
    const needed = new Set(record.alerts.filter((alert) => !alert.outcome).flatMap((alert) => alert.branches));
    const entries = Object.entries(record.branches).filter(([name, branch]) => needed.has(name) || branch.agent || Math.max(branch.firstAtMs, branch.movedAtMs) > past);
    record.branches = Object.fromEntries(entries.slice(-KEPT));
  }

  start() {
    this.stop();
    this.timer = setInterval(() => { this.tick().catch(swallow("branch-conflicts", { repeatMs: HOURLY })); }, TICK_MS);
    this.timer.unref?.();
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}
