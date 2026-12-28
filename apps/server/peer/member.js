// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// This machine as a member of groups: what it tells the others, what it accepts from them, and how it steps back when
// another machine took over from it.
import fs from "node:fs/promises";
import path from "node:path";
import { Repository } from "../backup/repository.js";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { keepApart } from "./apart.js";
import { groupStore, memberOf } from "./group.js";
import { loadIdentity } from "./identity.js";
import { PeerError } from "./limits.js";
import { callMember } from "./member-client.js";
import { bodyHash, proven } from "./signed.js";

export const standbyFile = (dataDir) => path.join(dataDir, "peers", "standby.json");
export const standbyState = (dataDir) => readJsonFile(standbyFile(dataDir), null);

export class PeerMember {
  /**
   * @param {{ dataDir: string, home: string, keeper: import("./keeper.js").PeerKeeper, source: import("./source.js").PeerSource,
   *   projects?: () => { id: string, name?: string, root: string }[], hold?: () => Promise<any>, onStandby?: () => any,
   *   audit?: (action: string, details: object) => void, now?: () => number, log?: (message: string) => void, allowed?: (ip: string) => boolean }} options
   */
  constructor({ dataDir, home, keeper, source, projects = () => [], hold = async () => {}, onStandby = () => {}, audit = () => {}, now = Date.now, log = () => {}, allowed }) {
    this.options = { dataDir, home, keeper, source, projects, hold, onStandby, audit, now, log, allowed };
    this.groups = groupStore(dataDir);
    this.stepping = Promise.resolve();
    /** The copy of each group last read, while nothing new arrived. @type {Map<string, { stamp: string, copy: any }>} */
    this.copies = new Map();
  }

  identity() { return loadIdentity(this.options.dataDir); }

  async held(groupId) {
    const list = await this.groups.get(String(groupId));
    if (!list) throw new PeerError(404, "unknown", "Unknown group.");
    return list;
  }

  /** The machines of the groups this one belongs to, without any key. */
  async addresses() {
    const identity = await this.identity();
    return { groups: Object.entries(await this.groups.all()).map(([groupId, chain]) => {
      const list = chain.at(-1);
      return { groupId, epoch: list.epoch, self: identity.id, activeId: list.activeId, members: list.members.map(({ id, name, addresses, pin, role }) => ({ id, name, addresses, pin, role })) };
    }) };
  }

  /** The newest version of the group's data this machine holds and can open. */
  async copyOf(groupId) {
    const identity = await this.identity();
    const list = await this.groups.get(groupId);
    const sealed = memberOf(list, identity.id)?.keys?.[identity.id];
    const pairing = (await this.options.keeper.pairings()).find((item) => item.groupId === groupId && item.tokenHash);
    if (!sealed || !pairing) return null;
    // The screen asks every few seconds: the copy is opened again only when something was written to it.
    const stamp = `${pairing.id} ${pairing.lastWriteAt}`;
    const known = this.copies.get(groupId);
    if (known?.stamp === stamp) return known.copy;
    try {
      const repository = await Repository.open(pairing.root, { key: identity.unseal(sealed) });
      const latest = (await repository.readAll({ first: true })).snapshots[0];
      if (!latest) return null;
      const { manifest } = latest;
      const copy = { pairingId: pairing.id, name: latest.name, epoch: manifest.machine?.epoch || 1, number: manifest.machine?.number || 0, memberId: manifest.machine?.memberId || "", at: manifest.createdAt, status: manifest.status, failed: manifest.failed?.length || 0 };
      this.copies.set(groupId, { stamp, copy });
      return copy;
    } catch (error) {
      this.options.log(`group: the copy cannot be read: ${error.message}`);
      return null;
    }
  }

  /** Asked by another member. */
  async state(groupId, request) {
    const list = await this.held(groupId);
    const identity = await this.identity();
    const asking = memberOf(list, String(request.headers["x-noyau-member"] || ""));
    if (!proven(request.headers, asking, { method: "GET", url: request.originalUrl, to: identity.id, body: bodyHash("") })) throw new PeerError(403, "not-a-member", "This machine is not a member of the group.");
    const copy = await this.copyOf(groupId);
    return { memberId: identity.id, epoch: list.epoch, version: list.version, active: list.activeId === identity.id, lists: await this.groups.history(groupId),
      copy: copy && { epoch: copy.epoch, number: copy.number, at: copy.at, status: copy.status } };
  }

  /** A list brought by the active machine, or by one that just took over. */
  async receive(groupId, lists) {
    const before = await this.held(groupId);
    const next = await this.groups.accept(groupId, lists);
    // What the replaced machine was writing when it stopped must not hold the new one back.
    if (next.activeId !== before.activeId) await this.options.keeper.releaseGroup(groupId);
    await this.changed(groupId);
    return {};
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
    const by = memberOf(list, list.activeId)?.name || "";
    const state = { groupId, epoch: list.epoch, by, since: new Date(this.options.now()).toISOString(), apart: null };
    await fs.mkdir(path.dirname(standbyFile(dataDir)), { recursive: true, mode: 0o700 });
    await writeJsonAtomic(standbyFile(dataDir), state, { mode: 0o600 });
    await source.change((saved) => { saved.former = saved.destinations; saved.destinations = []; saved.removed = []; });
    this.options.audit("peer.standby", { name: by });
    const number = list.from?.memberId === identity.id ? list.from.number : Number.MAX_SAFE_INTEGER;
    const apart = await keepApart({ dataDir, home: this.options.home, projects: this.options.projects(), number, now: this.options.now })
      .catch((error) => { this.options.log(`group: differences not listed: ${error.message}`); return null; });
    await writeJsonAtomic(standbyFile(dataDir), { ...state, apart }, { mode: 0o600 });
    await this.options.onStandby();
    return true;
  }

  /** One other member's answer, or null when it cannot be reached. Its lists are applied if they are news. */
  async ask(list, member, timeoutMs) {
    const identity = await this.identity();
    try {
      const answer = await callMember(member, "GET", `/api/peer/v1/group/${list.groupId}/state`, { proof: { identity, groupId: list.groupId, epoch: list.epoch, to: member.id }, allowed: this.options.allowed, timeoutMs });
      if (answer.epoch > list.epoch) await this.groups.accept(list.groupId, answer.lists).catch((error) => this.options.log(`group: ${member.name} sent a list that was refused: ${error.message}`));
      return answer;
    } catch (error) {
      this.options.log(`group: ${member.name} did not answer: ${error.message}`);
      return null;
    }
  }

  /**
   * The active machine asks the members that could have taken over. True when one did: this machine is now on standby.
   * @param {{ timeoutMs?: number }} [options]
   */
  async check({ timeoutMs = 4000 } = {}) {
    const { groupId } = await this.options.source.saved();
    if (!groupId) return false;
    const identity = await this.identity();
    const list = await this.groups.get(groupId);
    if (!list) return false;
    if (list.activeId === identity.id) await Promise.all(list.members.filter((item) => item.role === "takeover" && item.id !== identity.id).map((item) => this.ask(list, item, timeoutMs)));
    return this.changed(groupId);
  }
}
