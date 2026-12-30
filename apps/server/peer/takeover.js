// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// "Take over here": this machine restores the group's latest copy it holds, then leads the group under a new epoch.
// The restore is staged while Noyau runs and applied at the next start, all of it or none of it; only then does the
// epoch move. A person asks for it: no majority is needed, and the screen says when two machines could run.
import fs from "node:fs/promises";
import path from "node:path";
import { HOLD_FILE } from "../backup/outgoing-hold.js";
import { Repository } from "../backup/repository.js";
import { collect } from "../backup/run.js";
import { describeSnapshot, pendingRestore, stage } from "../backup/restore.js";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { projectsOf, refsOf } from "./apart.js";
import { compareCopies } from "./copies.js";
import { memberOf, REMOVED, signList } from "./group.js";
import { PeerError } from "./limits.js";
import { settle } from "./settle.js";
import { standbyFile, standbyState, tookFile } from "./member.js";
import { forgetWin, readVote } from "./votes.js";

/** What belongs to this machine and not to the Noyau it carries: its certificate, how it listens and which one it is. */
// The listen markers go with server.json: they say what this machine chose, or was, never the one it takes over from.
export const MACHINE_ENTRIES = ["tls", "easy-address", "server.json", "instance-id", "listen-host-fresh-install.json", "listen-host-migration.json"];
const takeoverFile = (dataDir) => path.join(dataDir, "peers", "takeover.json");
const resultFile = (dataDir) => path.join(dataDir, "peers", "takeover-result.json");

/** What the owner is told after a takeover nobody pressed, or null. */
export const takeoverNotice = (taken) => (taken?.status === "taken" && taken.automatic ? { kind: "info", level: "alert", title: "Another computer took over",
  body: "This one was elected and leads now. Automations are off, agents wait for a message and computer control is off. Turn back on what you need.",
  tag: `peer-elected-${taken.at}`, url: "/?view=settings&section=peers" } : null);

export const takeoverResult = (dataDir) => readJsonFile(resultFile(dataDir), null);
export const takeoverPending = (dataDir) => readJsonFile(takeoverFile(dataDir), null);

/** A takeover whose data is in place, or was due, and that was not concluded: it is tried again at each start. */
export const takeoverUnfinished = async (dataDir) => !await pendingRestore(dataDir) && Boolean(await takeoverPending(dataDir).catch(() => true));

export class Takeover {
  /**
   * @param {{ dataDir: string, home: string, workspaceRoot: string, member: import("./member.js").PeerMember,
   *   signedIn?: (engine: string) => Promise<boolean>, release?: () => Promise<any>, now?: () => number }} options
   */
  constructor({ dataDir, home, workspaceRoot, member, signedIn = async () => true, release = async () => {}, now = Date.now }) {
    this.options = { dataDir, home, workspaceRoot, member, signedIn, release, now };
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
    const copies = await member.copiesOf(groupId);
    return { identity, list, me, copy: copies?.copy || null, partial: copies?.partial || null, standby: await standbyState(this.options.dataDir) };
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
    const { identity, list, standby } = await this.candidate(groupId);
    const answers = await member.askAll(list, 4000);
    // What they answered may have moved the group on.
    const now = await member.held(groupId);
    const active = answers.find((entry) => entry.item.id === now.activeId && entry.item.id !== identity.id);
    const copies = await member.copiesOf(groupId);
    const copy = copies?.copy || null;
    const newer = answers.filter((entry) => entry.answer?.copy && copy && compareCopies({ machine: entry.answer.copy }, { machine: copy }) > 0)
      .map((entry) => ({ name: entry.item.name, at: entry.answer.copy.at }));
    let engines = [];
    if (copy) {
      const repository = await this.open(groupId);
      const described = await describeSnapshot(repository, copy.name);
      engines = [...new Set(described.conversations.map((item) => item.assistant).filter((item) => item && item !== "shell"))];
    }
    const missing = [];
    for (const engine of engines) if (!(await signedIn(engine).catch(() => false))) missing.push(engine);
    const shown = (item) => item && { name: item.name, at: item.at, status: item.status, failed: item.failed };
    return {
      groupId, epoch: now.epoch,
      active: { name: memberOf(now, now.activeId)?.name || "", answers: Boolean(active?.answer), leading: Boolean(active?.answer?.active) },
      copy: shown(copy), partial: shown(copies?.partial), newer, engines: missing,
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

  /**
   * Stages the restore of the copy the owner was shown, named. It is applied, and the group moves on, at the next start.
   * @param {string} groupId
   * @param {{ copy?: string, elected?: { epoch: number, votes: { from: string, proof: string }[] } }} [choice] `elected` when a majority chose this machine
   */
  async start(groupId, { copy: wanted, elected } = {}) {
    const { dataDir, home, workspaceRoot, now } = this.options;
    if (await pendingRestore(dataDir)) throw new PeerError(409, "restore-waiting", "A restore is waiting. Cancel it or restart Noyau first.");
    if (await takeoverPending(dataDir)) throw new PeerError(409, "unfinished", "The last takeover is not finished. Restart Noyau first.");
    const { list, copy, partial } = await this.candidate(groupId);
    if (!copy) throw new PeerError(409, "no-copy", "No copy has arrived here yet.");
    const chosen = wanted ? [copy, partial].find((item) => item?.name === wanted) : copy;
    if (!chosen) throw new PeerError(409, "copy-changed", "A newer copy arrived since the screen was shown. Look again.");
    const repository = await this.open(groupId);
    const described = await describeSnapshot(repository, chosen.name);
    const { machine, createdAt } = described.manifest;
    await fs.mkdir(path.dirname(takeoverFile(dataDir)), { recursive: true, mode: 0o700 });
    // Written first: a restore that is applied without this note would leave the group as it was, never the reverse.
    await writeJsonAtomic(takeoverFile(dataDir), { groupId, epoch: list.epoch, snapshot: createdAt, at: new Date(now()).toISOString(), ...(elected ? { elected } : {}),
      from: { memberId: machine?.memberId || list.activeId, epoch: machine?.epoch || list.epoch, number: machine?.number || 0 } }, { mode: 0o600 });
    try {
      const staged = await stage(repository, described, { type: "all" }, { home, dataDir, workspaceRoot }, { keep: MACHINE_ENTRIES });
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
    // The restore writes the hold with the data, or neither: the hold naming this copy is what says it was applied.
    // The report only says why not, and what was left out: it may be missing.
    const hold = await readJsonFile(path.join(dataDir, HOLD_FILE), null);
    const done = note.applied === true || (hold?.snapshot === note.snapshot && hold.since >= note.at);
    const report = await readJsonFile(path.join(dataDir, "backup", "restore-report.json"), null);
    const about = report?.snapshot === note.snapshot && report.appliedAt >= note.at ? report : null;
    let result = { status: "unchanged", at: new Date(now()).toISOString(), copyAt: note.snapshot, reason: about?.reason || "", held: [], failed: [] };
    if (done) {
      // What is held is noted before the files change: after a crash, the next start still has the list.
      // Noted once and for all: a later start concludes the same, whatever became of the hold.
      note.applied = true;
      await writeJsonAtomic(takeoverFile(dataDir), note, { mode: 0o600 });
      const before = note.held || [];
      let held = before;
      await settle(dataDir, { now, record: async (found) => {
        held = [...before, ...found.filter((item) => !before.some((other) => JSON.stringify(other) === JSON.stringify(item)))];
        await writeJsonAtomic(takeoverFile(dataDir), { ...note, held }, { mode: 0o600 });
      } });
      if (await this.lead(note)) {
        await fs.rm(standbyFile(dataDir), { force: true });
        result = { ...result, status: "taken", held, failed: (about?.failed || []).slice(0, 100), ...(note.elected ? { automatic: true } : {}) };
        // Nobody is there to turn them on: that is what automatic takeover is for. What waited to be sent stays listed.
        if (note.elected) await this.options.release();
      } else result = { ...result, status: "superseded", held };
    }
    // Elected and not leading: the others must not keep waiting for this machine.
    if (note.elected && result.status !== "taken") await forgetWin(dataDir, note.groupId);
    await writeJsonAtomic(resultFile(dataDir), result, { mode: 0o600 });
    await fs.rm(takeoverFile(dataDir), { force: true });
    return result;
  }

  /** What is here as this machine starts to lead: what it does alone is told apart from it, should another win. */
  async snapshotOwn() {
    const { dataDir, home, member } = this.options;
    const found = await collect({ dataDir, home, projects: await projectsOf(dataDir, member.options.projects) });
    const files = found.items.filter((item) => item.k !== "secrets" && item.link === undefined).map((item) => [item.r, item.p, item.size, item.mtimeMs]);
    const repos = [];
    for (const { root } of found.repositories) {
      const refs = await refsOf(root).catch(() => null);
      if (refs) repos.push({ root, refs });
    }
    await writeJsonAtomic(tookFile(dataDir), { at: new Date(this.options.now()).toISOString(), files, repos }, { mode: 0o600 });
  }

  /**
   * Signs the list that makes this machine the active one, and makes the others its destinations. False when it was
   * elected and another one, a person's choice or a later election, leads already.
   */
  async lead(note) {
    const { dataDir, member, now } = this.options;
    const { source, keeper } = member.options;
    const identity = await member.identity();
    let list = await member.held(note.groupId);
    if (!(list.activeId === identity.id && list.epoch > note.epoch)) {
      const own = await source.options.self();
      // Asked again just before signing: a list made here must not bring back a member another one saw removed.
      const answers = await member.askAll(list, 4000);
      list = await member.held(note.groupId);
      const gone = member.removedAmong(list, answers.map((item) => item.answer));
      if (note.elected && list.epoch >= note.elected.epoch && list.activeId !== identity.id) return false;
      // A person's takeover goes above every vote it can learn of, so that two of the same epoch stay the exception.
      const voted = Math.max((await readVote(dataDir, note.groupId))?.votedEpoch || 0, ...answers.map((item) => item.answer?.voted || 0));
      const epoch = note.elected ? note.elected.epoch : Math.max(list.epoch, note.epoch, voted) + 1;
      const how = note.elected ? { by: /** @type {const} */ ("election"), auto: true, votes: note.elected.votes } : { by: /** @type {const} */ ("owner") };
      list = signList({ groupId: note.groupId, epoch, version: list.version + 1, activeId: identity.id, from: note.from, ...how,
        removed: [...(list.removed || []), ...gone].slice(-REMOVED),
        members: list.members.filter((item) => !gone.some((removed) => removed.id === item.id)).map((item) => (item.id === identity.id ? { ...item, pin: own.pin || item.pin, addresses: own.addresses.length ? own.addresses : item.addresses, repository: null, keys: {} } : item)) }, identity);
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
    // Only tells apart what this machine does alone later: never a reason to fail the takeover.
    await this.snapshotOwn().catch((error) => member.options.log(`group: what is here was not noted: ${error.message}`));
    // What this machine kept for the group is now its own data: the next active one gets a new copy here.
    const pairing = (await keeper.pairings()).find((item) => item.groupId === note.groupId && item.tokenHash);
    if (pairing) await keeper.revoke(pairing.id, { moved: true });
    return true;
  }
}
