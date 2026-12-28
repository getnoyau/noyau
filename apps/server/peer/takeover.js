// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// "Take over here": this machine restores the group's latest copy it holds, then leads the group under a new epoch.
// The restore is staged while Noyau runs and applied at the next start, all of it or none of it; only then does the
// epoch move. A person asks for it: no majority is needed, and the screen says when two machines could run.
import fs from "node:fs/promises";
import path from "node:path";
import { Repository } from "../backup/repository.js";
import { describeSnapshot, pendingRestore, stage } from "../backup/restore.js";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { memberOf, signList } from "./group.js";
import { PeerError } from "./limits.js";
import { settle } from "./settle.js";
import { standbyFile, standbyState } from "./member.js";

/** What belongs to this machine and not to the Noyau it carries: its certificate and how it listens. */
export const MACHINE_ENTRIES = ["tls", "server.json"];
const takeoverFile = (dataDir) => path.join(dataDir, "peers", "takeover.json");
const resultFile = (dataDir) => path.join(dataDir, "peers", "takeover-result.json");

export const takeoverResult = (dataDir) => readJsonFile(resultFile(dataDir), null);
export const takeoverPending = (dataDir) => readJsonFile(takeoverFile(dataDir), null);

/** The newest complete copy, else the newest one. */
async function latest(repository) {
  const newest = (await repository.readAll({ first: true })).snapshots[0];
  if (!newest || newest.manifest.status === "complete") return newest || null;
  return (await repository.readAll()).snapshots.filter((item) => item.manifest.status === "complete").sort((a, b) => b.manifest.createdAt.localeCompare(a.manifest.createdAt))[0] || newest;
}

export class Takeover {
  /**
   * @param {{ dataDir: string, home: string, workspaceRoot: string, member: import("./member.js").PeerMember,
   *   signedIn?: (engine: string) => Promise<boolean>, now?: () => number }} options
   */
  constructor({ dataDir, home, workspaceRoot, member, signedIn = async () => true, now = Date.now }) {
    this.options = { dataDir, home, workspaceRoot, member, signedIn, now };
  }

  /** The owner read what the last takeover left. */
  async dismiss() { await fs.rm(resultFile(this.options.dataDir), { force: true }); }

  /** The list and the copy of a group this machine can take over. */
  async candidate(groupId) {
    const { member } = this.options;
    const identity = await member.identity();
    const list = await member.held(groupId);
    const me = memberOf(list, identity.id);
    if (!me || me.role !== "takeover") throw new PeerError(403, "role", "This machine only keeps the copy: it cannot take over.");
    if (list.activeId === identity.id) throw new PeerError(409, "already-active", "This machine is already the active one.");
    return { identity, list, me, copy: await member.copyOf(groupId), standby: await standbyState(this.options.dataDir) };
  }

  /** The groups of this machine it could lead, and where each stands. */
  async offers() {
    const { member, dataDir } = this.options;
    const identity = await member.identity();
    const standby = await standbyState(dataDir);
    const pairings = (await member.options.keeper.pairings()).filter((item) => item.groupId && item.tokenHash && item.role === "takeover");
    const ids = new Set([...pairings.map((item) => item.groupId), ...(standby ? [standby.groupId] : [])]);
    const offers = [];
    for (const groupId of ids) {
      const list = await member.groups.get(groupId);
      const me = memberOf(list, identity.id);
      if (!list || me?.role !== "takeover" || list.activeId === identity.id) continue;
      const copy = await member.copyOf(groupId);
      offers.push({ groupId, active: memberOf(list, list.activeId)?.name || "", epoch: list.epoch, standby: standby?.groupId === groupId,
        copy: copy && { at: copy.at, status: copy.status, failed: copy.failed } });
    }
    return offers;
  }

  /** What the owner reads before pressing: the active one, the copy, what this machine lacks. */
  async survey(groupId) {
    const { member, signedIn } = this.options;
    const { identity, list, copy, standby } = await this.candidate(groupId);
    const answers = await Promise.all(list.members.filter((item) => item.role === "takeover" && item.id !== identity.id)
      .map(async (item) => ({ item, answer: await member.ask(list, item, 4000) })));
    // What they answered may have moved the group on.
    const now = await member.held(groupId);
    const active = answers.find((entry) => entry.item.id === now.activeId);
    const newer = answers.filter((entry) => entry.answer?.copy && copy && (entry.answer.copy.epoch - copy.epoch || entry.answer.copy.number - copy.number) > 0)
      .map((entry) => ({ name: entry.item.name, at: entry.answer.copy.at }));
    let engines = [];
    if (copy) {
      const repository = await this.open(groupId);
      const described = await describeSnapshot(repository, copy.name);
      engines = [...new Set(described.conversations.map((item) => item.assistant).filter((item) => item && item !== "shell"))];
    }
    const missing = [];
    for (const engine of engines) if (!(await signedIn(engine).catch(() => false))) missing.push(engine);
    return {
      groupId, epoch: now.epoch,
      active: { name: memberOf(now, now.activeId)?.name || "", answers: Boolean(active?.answer), leading: Boolean(active?.answer?.active) },
      copy: copy && { at: copy.at, status: copy.status, failed: copy.failed }, newer, engines: missing,
      // Without a copy, a machine that was replaced can only go on with what it has.
      ownData: standby?.groupId === groupId,
      apart: standby?.apart || null,
    };
  }

  async open(groupId) {
    const { identity, me, copy } = await this.candidate(groupId);
    const sealed = me.keys?.[identity.id];
    const pairing = (await this.options.member.options.keeper.pairings()).find((item) => item.id === copy?.pairingId);
    if (!sealed || !pairing) throw new PeerError(409, "no-copy", "No copy has arrived here yet.");
    return Repository.open(pairing.root, { key: identity.unseal(sealed) });
  }

  /** Stages the restore. It is applied, and the group moves on, at the next start. */
  async start(groupId) {
    const { dataDir, home, workspaceRoot, now } = this.options;
    if (await pendingRestore(dataDir)) throw new PeerError(409, "restore-waiting", "A restore is waiting. Cancel it or restart Noyau first.");
    const { list, copy } = await this.candidate(groupId);
    if (!copy) throw new PeerError(409, "no-copy", "No copy has arrived here yet.");
    const repository = await this.open(groupId);
    const chosen = await latest(repository);
    if (!chosen) throw new PeerError(409, "no-copy", "No copy has arrived here yet.");
    await fs.mkdir(path.dirname(takeoverFile(dataDir)), { recursive: true, mode: 0o700 });
    // Written first: a restore that is applied without this note would leave the group as it was, never the reverse.
    await writeJsonAtomic(takeoverFile(dataDir), { groupId, epoch: list.epoch, snapshot: chosen.manifest.createdAt, at: new Date(now()).toISOString(),
      from: { memberId: chosen.manifest.machine?.memberId || list.activeId, epoch: chosen.manifest.machine?.epoch || list.epoch, number: chosen.manifest.machine?.number || 0 } }, { mode: 0o600 });
    try {
      const staged = await stage(repository, await describeSnapshot(repository, chosen.name), { type: "all" }, { home, dataDir, workspaceRoot }, { keep: MACHINE_ENTRIES });
      return { unavailable: staged.unavailable };
    } catch (error) {
      await fs.rm(takeoverFile(dataDir), { force: true });
      throw error;
    }
  }

  /** A replaced machine that goes on with its own data, when nothing newer can be restored. */
  async resume(groupId) {
    const { dataDir } = this.options;
    const { list, standby } = await this.candidate(groupId);
    if (standby?.groupId !== groupId) throw new PeerError(409, "no-copy", "No copy has arrived here yet.");
    await this.lead({ groupId, epoch: list.epoch, from: null });
    await fs.rm(standbyFile(dataDir), { force: true });
  }

  /** At start, after any staged restore was applied or undone. Safe to run again after a crash. */
  async finish() {
    const { dataDir, now } = this.options;
    const note = await takeoverPending(dataDir);
    if (!note) return null;
    // Still waiting to be applied: nothing to conclude yet.
    if (await pendingRestore(dataDir)) return null;
    const report = await readJsonFile(path.join(dataDir, "backup", "restore-report.json"), null);
    const done = report?.status === "restored" && report.snapshot === note.snapshot && report.appliedAt >= note.at;
    let result = { status: "unchanged", at: new Date(now()).toISOString(), copyAt: note.snapshot, reason: report?.reason || "", held: [], failed: [] };
    if (done) {
      const held = await settle(dataDir, { now });
      await this.lead(note);
      await fs.rm(standbyFile(dataDir), { force: true });
      result = { ...result, status: "taken", held, failed: report.failed.slice(0, 100) };
    }
    await writeJsonAtomic(resultFile(dataDir), result, { mode: 0o600 });
    await fs.rm(takeoverFile(dataDir), { force: true });
    return result;
  }

  /** Signs the list that makes this machine the active one, and makes the others its destinations. */
  async lead(note) {
    const { dataDir, member, now } = this.options;
    const { source, keeper } = member.options;
    const identity = await member.identity();
    let list = await member.held(note.groupId);
    if (!(list.activeId === identity.id && list.epoch > note.epoch)) {
      const own = await source.options.self();
      list = signList({ groupId: note.groupId, epoch: Math.max(list.epoch, note.epoch) + 1, version: list.version + 1, activeId: identity.id, from: note.from,
        members: list.members.map((item) => (item.id === identity.id ? { ...item, pin: own.pin || item.pin, addresses: own.addresses.length ? own.addresses : item.addresses, repository: null, keys: {} } : item)) }, identity);
      // The epoch is on disk before anything is done under it.
      await member.groups.set(list);
    }
    const me = identity.id;
    await source.change((data) => {
      const known = new Map([...(data.former || []), ...data.destinations].filter((item) => item.memberId).map((item) => [item.memberId, item]));
      // Destinations of this machine's own earlier pairings were for data that is no longer here.
      const replaced = data.groupId === note.groupId ? data.replaced || [] : [...data.destinations, ...(data.replaced || [])];
      const destinations = list.members.filter((item) => item.id !== me && item.repository && item.keys?.[me]).map((item) => {
        const before = known.get(item.id);
        return { id: item.repository, memberId: item.id, card: { id: item.id, signKey: item.signKey, boxKey: item.boxKey }, grouped: true, name: item.name, role: item.role,
          addresses: item.addresses, pin: item.pin, token: before?.token || "", key: identity.unseal(item.keys[me]).toString("base64"), epoch: list.epoch,
          paused: false, alertHours: before?.alertHours || 24, pairedAt: before?.pairedAt || new Date(now()).toISOString() };
      });
      // Sending history of the data that was here before says nothing about the data restored.
      for (const key of Object.keys(data)) delete data[key];
      Object.assign(data, { groupId: note.groupId, destinations, removed: [], told: {}, replaced, copies: note.from?.number || 0 });
    });
    if (note.from) await fs.rm(path.join(dataDir, "peers", "history"), { recursive: true, force: true });
    // What this machine kept for the group is now its own data: the next active one gets a new copy here.
    const pairing = (await keeper.pairings()).find((item) => item.groupId === note.groupId && item.tokenHash);
    if (pairing) await keeper.revoke(pairing.id);
  }
}
