// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// This machine as a member of groups: what it tells the others, what it accepts from them, and how it steps back when
// another machine took over from it.
import fs from "node:fs/promises";
import path from "node:path";
import { Repository } from "../backup/repository.js";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { keepApart, projectsOf } from "./apart.js";
import { pickCopies, winnersOf } from "./copies.js";
import { groupStore, memberOf } from "./group.js";
import { loadIdentity, verify } from "./identity.js";
import { PeerError } from "./limits.js";
import { callMember } from "./member-client.js";
import { bodyHash, proven } from "./signed.js";
import { readVote } from "./votes.js";

export const standbyFile = (dataDir) => path.join(dataDir, "peers", "standby.json");
export const standbyState = (dataDir) => readJsonFile(standbyFile(dataDir), null);
/** What this machine held when it last took over, to tell what it did alone if another one wins after all. */
export const tookFile = (dataDir) => path.join(dataDir, "peers", "took.json");

/**
 * Why nothing may write to an agent here, or null. On standby nobody does until the owner was told and said to work here
 * anyway; then only a person, never an agent, a schedule or another program.
 * @param {string} dataDir @param {{ byPerson?: boolean }} [by]
 */
export async function standbyRefusal(dataDir, { byPerson = false } = {}) {
  const standby = await standbyState(dataDir);
  if (!standby || (standby.open && byPerson)) return null;
  const message = standby.open
    ? "This computer is on standby: only a person writes to its agents."
    : `${standby.by || "Another machine"} took over: this computer is on standby. To work here anyway, open Administration > Noyau pairing.`;
  return Object.assign(new PeerError(409, "standby", message), { statusCode: 409 });
}

export class PeerMember {
  /**
   * @param {{ dataDir: string, home: string, keeper: import("./keeper.js").PeerKeeper, source: import("./source.js").PeerSource,
   *   projects?: () => { id: string, name?: string, root: string }[], hold?: () => Promise<any>, onStandby?: () => any,
   *   stopAgents?: (() => Promise<any>) | null, audit?: (action: string, details: object) => void, now?: () => number, log?: (message: string) => void, allowed?: (ip: string) => boolean }} options
   */
  constructor({ dataDir, home, keeper, source, projects = () => [], hold = async () => {}, onStandby = () => {}, stopAgents = null, audit = () => {}, now = Date.now, log = () => {}, allowed }) {
    this.options = { dataDir, home, keeper, source, projects, hold, onStandby, stopAgents, audit, now, log, allowed };
    this.groups = groupStore(dataDir);
    this.stepping = Promise.resolve();
    /** The copies of each group last read, while nothing new arrived. @type {Map<string, { stamp: string, copies: any }>} */
    this.copies = new Map();
  }

  identity() { return loadIdentity(this.options.dataDir); }

  async held(groupId) {
    const list = await this.groups.get(String(groupId));
    if (!list) throw new PeerError(404, "unknown", "Unknown group.");
    return list;
  }

  /** The owner, told that another machine took over, works on this one anyway. */
  async openStandby() {
    const state = await standbyState(this.options.dataDir);
    if (!state) throw new PeerError(409, "not-standby", "This machine is not on standby.");
    await writeJsonAtomic(standbyFile(this.options.dataDir), { ...state, open: true }, { mode: 0o600 });
    this.options.audit("peer.standby-open", { name: state.by });
  }

  /** The machines of the groups this one belongs to, without any key. */
  async addresses() {
    const identity = await this.identity();
    const standby = await standbyState(this.options.dataDir);
    return { groups: Object.entries(await this.groups.all()).map(([groupId, chain]) => {
      const list = chain.at(-1);
      return { groupId, standby: standby?.groupId === groupId, epoch: list.epoch, self: identity.id, activeId: list.activeId, members: list.members.map(({ id, name, addresses, pin, role }) => ({ id, name, addresses, pin, role })) };
    }) };
  }

  /**
   * The versions of the group's data this machine holds and can open: the newest complete one, which a takeover
   * restores, and the newest one when that is another, incomplete one.
   */
  async copiesOf(groupId) {
    const identity = await this.identity();
    const list = await this.groups.get(groupId);
    const sealed = memberOf(list, identity.id)?.keys?.[identity.id];
    const pairing = (await this.options.keeper.pairings()).find((item) => item.groupId === groupId && item.tokenHash);
    if (!sealed || !pairing) return null;
    // The screen asks every few seconds: the copy is opened again only when something was written to it.
    const stamp = `${pairing.id} ${pairing.lastWriteAt} ${list.epoch} ${list.activeId}`;
    const known = this.copies.get(groupId);
    if (known?.stamp === stamp) return known.copies;
    try {
      const repository = await Repository.open(pairing.root, { key: identity.unseal(sealed) });
      const { newest, complete } = pickCopies((await repository.readAll()).snapshots, winnersOf(await this.groups.history(groupId)));
      if (!newest) return null;
      const seen = ({ name, manifest }) => ({ pairingId: pairing.id, name, epoch: manifest.machine?.epoch || 1, number: manifest.machine?.number || 0, memberId: manifest.machine?.memberId || "", at: manifest.createdAt, status: manifest.status, failed: manifest.failed?.length || 0 });
      const copies = { copy: seen(complete || newest), partial: complete && complete !== newest ? seen(newest) : null };
      this.copies.set(groupId, { stamp, copies });
      return copies;
    } catch (error) {
      this.options.log(`group: the copy cannot be read: ${error.message}`);
      return null;
    }
  }

  async copyOf(groupId) { return (await this.copiesOf(groupId))?.copy || null; }

  /** Asked by another member. */
  async state(groupId, request) {
    const list = await this.held(groupId);
    const identity = await this.identity();
    const asking = memberOf(list, String(request.headers["x-noyau-member"] || ""));
    if (!proven(request.headers, asking, { method: "GET", url: request.originalUrl, to: identity.id, body: bodyHash("") })) throw new PeerError(403, "not-a-member", "This machine is not a member of the group.");
    const copy = await this.copyOf(groupId);
    return { memberId: identity.id, voted: (await readVote(this.options.dataDir, list.groupId))?.votedEpoch || 0, epoch: list.epoch, version: list.version, active: list.activeId === identity.id, lists: await this.groups.history(groupId),
      copy: copy && { epoch: copy.epoch, number: copy.number, at: copy.at, status: copy.status } };
  }

  /** A list brought by the active machine, or by one that just took over. */
  async receive(groupId, lists) {
    await this.adopt(groupId, lists);
    await this.changed(groupId);
    // The copy this machine keeps for the group, so that the active one opens another when it is gone.
    // A copy its owner stopped is still named: it is not opened again behind their back.
    const kept = (await this.options.keeper.pairings()).filter((item) => item.groupId === groupId && !item.moved);
    return { repository: (kept.find((item) => item.tokenHash) || kept.at(-1))?.id || null };
  }

  async adopt(groupId, lists) {
    const before = await this.held(groupId);
    const next = await this.groups.accept(groupId, lists);
    // What the replaced machine was writing when it stopped must not hold the new one back.
    if (next.activeId !== before.activeId) await this.options.keeper.releaseGroup(groupId);
  }

  /** The active machine asks this one to keep a copy. */
  async openRepository(groupId, request) {
    const list = await this.held(groupId);
    const identity = await this.identity();
    const active = memberOf(list, list.activeId);
    if (!proven(request.headers, active, { method: "POST", url: request.originalUrl, to: identity.id, body: request.bodyHash || bodyHash("") })
      || Number(request.headers["x-noyau-epoch"]) !== list.epoch) throw new PeerError(403, "not-active", "Only the active machine of this group may ask this.");
    return { id: (await this.options.keeper.openForGroup(groupId, active.name)).id };
  }

  /** Steps back when this machine was the group's source and the list now names another one. One at a time. */
  changed(groupId) {
    const step = () => this.#stepBack(groupId);
    const done = this.stepping.then(step, step);
    this.stepping = done.then(() => {}, () => {});
    return done;
  }

  async #stepBack(groupId) {
    const { source, dataDir } = this.options;
    const data = await source.saved();
    const identity = await this.identity();
    const list = await this.groups.get(groupId);
    if (data.groupId !== groupId || !list || list.activeId === identity.id || await standbyState(dataDir)) return false;
    // The hold first: whatever happens next, nothing leaves this machine on its own any more.
    await this.options.hold();
    const took = (await this.groups.history(groupId)).some((item) => item.epoch === list.epoch && item.activeId === identity.id);
    const by = memberOf(list, list.activeId)?.name || "";
    const state = { groupId, epoch: list.epoch, by, since: new Date(this.options.now()).toISOString(), apart: null };
    await fs.mkdir(path.dirname(standbyFile(dataDir)), { recursive: true, mode: 0o700 });
    await writeJsonAtomic(standbyFile(dataDir), state, { mode: 0o600 });
    await source.change((saved) => { saved.former = saved.destinations; saved.destinations = []; saved.removed = []; });
    this.options.audit("peer.standby", { name: by });
    // Which copy this machine's own changes are compared with: the one the new active started from, or, when both took
    // over at once, what this one had when it did.
    const number = took ? "took" : list.from?.memberId === identity.id ? list.from.number : Number.MAX_SAFE_INTEGER;
    await writeJsonAtomic(standbyFile(dataDir), { ...state, number }, { mode: 0o600 });
    // At start the agents are not reachable yet: the server stops them, then asks for the comparison.
    if (this.options.stopAgents) {
      await this.options.stopAgents();
      await this.compare();
    }
    await this.options.onStandby();
    return true;
  }

  /** What this machine changed that the new active one does not have. Only once its agents are stopped. */
  async compare() {
    const { dataDir } = this.options;
    const state = await standbyState(dataDir);
    if (!state || state.apart) return;
    const apart = await keepApart({ dataDir, home: this.options.home, projects: await projectsOf(dataDir, this.options.projects), number: state.number, now: this.options.now })
      .catch((error) => { this.options.log(`group: differences not listed: ${error.message}`); return null; });
    await writeJsonAtomic(standbyFile(dataDir), { ...state, apart }, { mode: 0o600 });
  }

  /** One other member's answer, or null when it cannot be reached. Its lists are applied if they are news. */
  async ask(list, member, timeoutMs) {
    const identity = await this.identity();
    try {
      const answer = await callMember(member, "GET", `/api/peer/v1/group/${list.groupId}/state`, { proof: { identity, groupId: list.groupId, epoch: list.epoch, to: member.id }, allowed: this.options.allowed, timeoutMs });
      // A newer epoch, a newer list of this one, or another machine that took over at the same time.
      if (answer.lists?.length && answer.lists.at(-1).sig !== (await this.held(list.groupId)).sig) {
        await this.adopt(list.groupId, answer.lists).catch((error) => this.options.log(`group: ${member.name} sent a list that was refused: ${error.message}`));
      }
      return answer;
    } catch (error) {
      this.options.log(`group: ${member.name} did not answer: ${error.message}`);
      return null;
    }
  }

  /**
   * The members this machine's list still names although one of the answers shows they were removed. Only removals
   * carried by a list that a member able to take over signed count.
   */
  removedAmong(list, answers) {
    const gone = new Set();
    for (const signed of answers.flatMap((answer) => answer?.lists || [])) {
      const signer = memberOf(list, signed?.activeId);
      const { sig, ...body } = signed || {};
      if (signer?.role !== "takeover" || body.groupId !== list.groupId || !verify(signer.signKey, body, sig)) continue;
      for (const item of body.removed || []) if (memberOf(list, item.id)?.repository === item.repository && item.id !== signer.id) gone.add(item.id);
    }
    return list.members.filter((item) => gone.has(item.id)).map(({ id, repository }) => ({ id, repository }));
  }

  /** Every other member asked: what each answered, null when it could not be reached. */
  async askAll(list, timeoutMs) {
    const identity = await this.identity();
    return Promise.all(list.members.filter((item) => item.id !== identity.id).map(async (item) => ({ item, answer: await this.ask(list, item, timeoutMs) })));
  }

  /**
   * The active machine asks the others. True when one took over: this machine is now on standby. A removal one of them
   * knows of and this one does not is applied: the next upkeep signs the list without that member.
   * @param {{ timeoutMs?: number }} [options]
   */
  async check({ timeoutMs = 4000 } = {}) {
    const { groupId } = await this.options.source.saved();
    if (!groupId) return false;
    const identity = await this.identity();
    const list = await this.groups.get(groupId);
    if (!list) return false;
    if (list.activeId === identity.id) {
      const answers = await this.askAll(list, timeoutMs);
      const now = await this.held(groupId);
      const gone = now.activeId === identity.id ? this.removedAmong(now, answers.map((item) => item.answer)) : [];
      if (gone.length) await this.options.source.change((data) => { data.destinations = data.destinations.filter((item) => !gone.some((removed) => removed.repository === item.id)); });
    }
    return this.changed(groupId);
  }
}
