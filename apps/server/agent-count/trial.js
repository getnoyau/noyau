// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Dry run of the automatic number of agents: for each request an agent gives to another, what Noyau would have decided.
// It changes nothing. A note holds folders of the project, times and agent ids, never the words of the request.
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { HOURLY, swallow } from "../observability.js";
import { agentDecision, decisionSentence, sharePlace } from "./decision.js";
import { placesInText } from "./places.js";

const SWEEP_MS = 60_000;
const REQUESTS_WANTED = 40;
// A recipient is at work only some seconds after the message: it is not asked before whether it has finished.
const STARTUP_MS = 2 * 60_000;
const MAX_OPEN = 60;
// One request whose end was never seen must not stay open for ever.
const FORGET_MS = 24 * 60 * 60_000;

/**
 * @typedef {import("./decision.js").Agent & { engine: string }} ProjectAgent
 * @typedef {{ kind: "create" | "message", projectId: string, profileId: string | null, callerSessionId: string, engine: string, agentId?: string | null, text: string }} Request
 * @typedef {{ kind: string, projectId: string, profileId: string | null, callerSessionId: string, engine: string, atMs: number, places: string[],
 *   namedId: string | null, agentId: string | null, agentsAtWork: number, decision: import("./decision.js").Decision, sentence: string, wouldStartAtMs: number | null,
 *   finishedAtMs?: number, editedPlaces?: string[], sharedWith?: number, agentsAtWorkAtEnd?: number }} Note
 * @typedef {object} Deps
 * @property {string} file  the trial runs only where this file exists
 * @property {(projectId: string) => string | null} rootOf
 * @property {(projectId: string, profileId: string | null) => Promise<ProjectAgent[]>} agentsOf
 * @property {(engine: string, profileId: string | null, workingOnEngine: number) => Promise<import("./decision.js").Room>} roomFor
 * @property {(id: string, sinceMs: number) => Promise<{ places: string[], hasCommitted: boolean }>} workOf
 * @property {(id: string) => number} turnEndedAt  0 when unknown
 * @property {() => number} [now]
 */

export class AgentCountTrial {
  /** @param {Deps} deps */
  constructor(deps) {
    this.deps = { now: () => Date.now(), ...deps };
    /** @type {{ done: Note[], open: Note[] } | null} */
    this.notes = null;
    /** @type {Promise<unknown>} */
    this.chain = Promise.resolve();
  }

  async start() {
    const kept = await readJsonFile(this.deps.file, null);
    if (!kept) return;
    this.notes = { done: kept.done || [], open: kept.open || [] };
    setInterval(() => { void this.sweep(); }, SWEEP_MS).unref();
  }

  get isRunning() { return Boolean(this.notes && this.notes.done.length < REQUESTS_WANTED); }

  /** One at a time: two requests that arrive together are weighed one after the other. @param {() => Promise<void>} task */
  enqueue(task) {
    this.chain = this.chain.then(task).catch(swallow("agent-count-trial", { repeatMs: HOURLY }));
    return this.chain;
  }

  /**
   * Call it before the request goes out: the state of its recipient is read first. Returns what to call with the id of the
   * agent that got it. It never throws and nobody waits for it.
   * @param {Request} request @returns {(agentId: string | null) => void}
   */
  observe({ text, ...request }) {
    const notes = this.notes, root = this.deps.rootOf(request.projectId);
    // More words on a request already followed are not another request.
    const isFollowUp = notes?.open.some((note) => note.agentId === request.agentId && note.callerSessionId === request.callerSessionId);
    if (!this.isRunning || !notes || !root || isFollowUp || notes.open.length >= MAX_OPEN) return () => {};
    const atMs = this.deps.now();
    // Read before anything else: once the message is typed, its recipient is at work.
    const before = this.deps.agentsOf(request.projectId, request.profileId);
    const weighed = Promise.all([placesInText(root, text), before]).then(async ([places, agents]) => ({ places, ...await this.weigh({ ...request, places, namedId: request.agentId || null }, agents) }));
    weighed.catch(() => {});
    return (agentId) => {
      if (!agentId) return;
      void this.enqueue(async () => {
        const { places, decision, sentence, agentsAtWork } = await weighed;
        notes.open.push({
          kind: request.kind, projectId: request.projectId, profileId: request.profileId, callerSessionId: request.callerSessionId, engine: request.engine,
          atMs, places, namedId: request.agentId || null, agentId, agentsAtWork, decision, sentence, wouldStartAtMs: decision.action === "start" ? atMs : null,
        });
        await this.save();
      });
    };
  }

  /** @param {Pick<Note, "callerSessionId" | "profileId" | "engine" | "places" | "namedId">} request @param {ProjectAgent[]} all */
  async weigh({ callerSessionId, profileId, engine, places, namedId }, all) {
    const agents = all.filter((agent) => agent.id !== callerSessionId);
    const working = agents.filter((agent) => agent.isWorking);
    const room = await this.deps.roomFor(engine, profileId, working.filter((agent) => agent.engine === engine).length);
    const decision = agentDecision({ request: { agentId: namedId, places }, agents, room });
    return { decision, sentence: decisionSentence(decision, agents), agentsAtWork: working.length };
  }

  sweep() {
    return this.enqueue(async () => {
      if (!this.notes?.open.length) return;
      /** @type {Map<string, Promise<ProjectAgent[]>>} one reading of the screens for all the notes of a project */
      const read = new Map();
      for (const note of [...this.notes.open]) {
        const key = `${note.projectId}|${note.profileId}`;
        if (!read.has(key)) read.set(key, this.deps.agentsOf(note.projectId, note.profileId));
        const agents = await /** @type {Promise<ProjectAgent[]>} */ (read.get(key));
        if (!note.wouldStartAtMs && await this.canStart(note, agents)) note.wouldStartAtMs = this.deps.now();
        await this.close(note, agents);
      }
      await this.save();
    });
  }

  /** @param {Note} note @param {ProjectAgent[]} agents */
  async canStart(note, agents) {
    const { decision } = note;
    if (decision.action === "wait" && decision.afterId && this.deps.turnEndedAt(decision.afterId) > note.atMs) return true;
    // The agent that really got the request is at work on it: it does not hold up its own request.
    return (await this.weigh(note, agents.filter((agent) => agent.id !== note.agentId))).decision.action === "start";
  }

  /** @param {Note} note @param {ProjectAgent[]} agents */
  async close(note, agents) {
    const notes = this.notes, now = this.deps.now();
    if (!notes || now - note.atMs < STARTUP_MS) return;
    if (agents.find((agent) => agent.id === note.agentId)?.isWorking && now - note.atMs < FORGET_MS) return;
    notes.open = notes.open.filter((item) => item !== note);
    const work = await this.deps.workOf(note.agentId || "", note.atMs);
    // A report, a question or an answer is not a request: nothing of the project was changed after it.
    if (note.kind === "message" && !work.places.length && !work.hasCommitted) return;
    const others = agents.filter((agent) => agent.isWorking && agent.id !== note.agentId);
    notes.done.push({
      ...note, finishedAtMs: now, editedPlaces: work.places, agentsAtWorkAtEnd: others.length,
      sharedWith: others.filter((agent) => sharePlace(agent.places, work.places)).length,
    });
  }

  async save() { if (this.notes) await writeJsonAtomic(this.deps.file, this.notes); }
}
