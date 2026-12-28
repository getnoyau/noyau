// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Automatic takeover, wired: who votes, what a lost majority stops here, and what a won election starts. Off until the
// owner turns it on for a group; the rules themselves are in election.js.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { createElection, TIMES } from "./election.js";
import { memberOf, voteOf } from "./group.js";
import { PeerError } from "./limits.js";
import { standbyState } from "./member.js";
import { callMember } from "./member-client.js";
import { bodyHash, proven } from "./signed.js";
import { setAuto, syncGroup } from "./source-group.js";
import { takeoverPending } from "./takeover.js";
import { forgetWin, readVote, writeVote } from "./votes.js";

/** How long voters wait for a machine that restores the copy before it leads. */
const RESTORING_MS = 30 * 60_000;
/** After a takeover that failed to start, this machine does not stand again for this long. */
const FAILED_MS = 60 * 60_000;
/** Restarts caused by a lost majority wait twice as long each time, up to an hour; forgotten after a calm day. */
const RESTART = { wait: 60_000, most: 60 * 60_000, forget: 24 * 60 * 60_000 };
const CLOCK = { mono: () => performance.now(), wall: () => Date.now(), up: () => os.uptime() * 1000 };

const view = (list) => ({ epoch: list.epoch, version: list.version, activeId: list.activeId, voters: list.members.map((item) => item.id), takers: list.members.filter((item) => item.role === "takeover").map((item) => item.id) });

/**
 * @param {{ dataDir: string, member: import("./member.js").PeerMember, takeover: import("./takeover.js").Takeover, source: import("./source.js").PeerSource,
 *   outgoing: ReturnType<typeof import("../backup/outgoing-hold.js").createOutgoingHold>, stopAgents?: () => Promise<any>,
 *   restart?: () => Promise<boolean>, restartable?: () => Promise<boolean>, notify?: (entry: any) => any, audit?: (action: string, details: object) => void,
 *   log?: (message: string) => void, clock?: import("./election.js").Clock, times?: typeof TIMES, restartWait?: number, random?: () => number }} options
 */
export function createAuto({ dataDir, member, takeover, source, outgoing, stopAgents = async () => {}, restart = async () => false, restartable = async () => false,
  notify = () => {}, audit = () => {}, log = () => {}, clock = CLOCK, times = TIMES, restartWait = RESTART.wait, random }) {
  /** @type {Map<string, ReturnType<typeof createElection>>} */
  const elections = new Map();
  const failed = new Map();
  /** The group this machine leads under a lease, or null. */
  let governed = null;
  let frozen = outgoing.frozen();
  // At start a majority has the time of a lease to answer before running agents are stopped: a plain restart keeps them.
  let spare = frozen ? clock.mono() + times.lease : 0;
  let stopped = false;
  let restarted = false;
  const restarts = path.join(dataDir, "peers", "restarts.json");
  /** Just turned on: time for a majority to answer a first time. */
  let graceUntil = 0;
  let governing = Promise.resolve();

  outgoing.guard(() => !governed || clock.mono() < graceUntil || Boolean(elections.get(governed)?.valid()));

  async function election(groupId) {
    const known = elections.get(groupId);
    if (known) return known;
    const identity = await member.identity();
    // Won before a restart, with nothing left to take over and no list signed: given up. An active computer that renewed
    // its lead keeps it.
    if (!await takeoverPending(dataDir) && (await member.groups.current(groupId))?.activeId !== identity.id) await forgetWin(dataDir, groupId);
    if (elections.has(groupId)) return elections.get(groupId);
    const list = () => member.groups.current(groupId);
    const made = createElection({
      id: identity.id, clock, times, random,
      group: async () => { const held = await list(); return held && view(held); },
      enabled: async () => Boolean((await list())?.auto),
      load: () => readVote(dataDir, groupId),
      save: (kept) => writeVote(dataDir, groupId, kept),
      // The copy this machine would restore. None while it could not take over anyway.
      copy: async () => (Date.now() < (failed.get(groupId) || 0) || await takeoverPending(dataDir) ? null : member.copyOf(groupId)),
      send: async (to, message) => {
        const held = await list();
        const peer = memberOf(held, to);
        if (!peer) return null;
        return callMember(peer, "POST", `/api/peer/v1/group/${groupId}/election`, { json: message, timeoutMs: 4000, allowed: member.options.allowed,
          proof: { identity, groupId, epoch: held.epoch, to } }).catch(() => null);
      },
      onBehind: (peer, epoch) => { void behind(groupId, peer, epoch).catch((error) => log(`group: ${error.message}`)); },
      onElected: (epoch, votes) => elected(groupId, epoch, votes),
    });
    elections.set(groupId, made);
    return made;
  }

  /** A voter that lacks the latest list gets it; a higher epoch is learned by asking. */
  async function behind(groupId, peer, epoch) {
    let held = await member.groups.current(groupId);
    if (!held) return;
    if (epoch > held.epoch) { await member.check(); held = await member.groups.current(groupId); }
    if (held?.activeId !== (await member.identity()).id) return;
    await source.change((data) => { delete data.told[peer]; });
    await syncGroup(source);
  }

  async function elected(groupId, epoch, votes) {
    const identity = await member.identity();
    const made = await election(groupId);
    const own = { from: identity.id, proof: identity.sign(voteOf(groupId, epoch, identity.id, identity.id)) };
    try {
      await takeover.start(groupId, { elected: { epoch, votes: [...votes, own] } });
    } catch (error) {
      failed.set(groupId, Date.now() + FAILED_MS);
      await made.resign();
      log(`group: elected, but the takeover did not start: ${error.message}`);
      return void await notify({ kind: "info", level: "alert", title: "Automatic takeover failed", body: String(error.message).slice(0, 300), url: "/?view=settings&section=peers" });
    }
    audit("peer.elected", { groupId, epoch });
    // The voters are told to wait while the copy is restored and Noyau restarts.
    made.busy(RESTORING_MS);
    await made.tick();
    await restart();
  }

  // Agents are stopped, their conversations kept: a paused process is not possible, tmux resumes what it runs.
  /** Whether enough time passed since the last restart a lost majority caused; noted if so, on disk for the next start. */
  async function mayRestart() {
    const past = await readJsonFile(restarts, { count: 0, at: 0 });
    const since = Date.now() - past.at;
    const count = since > RESTART.forget ? 0 : past.count;
    if (count && since < Math.min(restartWait * 2 ** (count - 1), RESTART.most)) return false;
    await fs.mkdir(path.dirname(restarts), { recursive: true, mode: 0o700 });
    await writeJsonAtomic(restarts, { count: count + 1, at: Date.now() }, { mode: 0o600 });
    return true;
  }

  async function freeze() {
    if (!frozen) {
      frozen = true;
      outgoing.freeze();
      log("group: no majority answers, this computer stops until one does");
      audit("peer.frozen", {});
    }
    if (!stopped && clock.mono() >= spare) {
      stopped = true;
      await stopAgents().catch((error) => log(`group: agents not stopped: ${error.message}`));
    }
    // What was already started stops with a restart; it starts again when a majority answers. Asked again at each look
    // until the wait is over: a majority that comes and goes never makes a loop.
    if (!restarted && outgoing.ran() && await mayRestart()) {
      restarted = true;
      await restart();
    }
  }

  async function thaw() {
    if (!frozen) return;
    frozen = false;
    stopped = false;
    restarted = false;
    spare = 0;
    await outgoing.thaw();
    audit("peer.thawed", {});
  }

  /** Whether this machine, as the active one of an automatic group, may act now. */
  async function govern() {
    const { groupId } = await source.saved();
    const list = groupId && await member.groups.current(groupId);
    const mine = Boolean(list?.auto) && list.activeId === (await member.identity()).id && !await standbyState(dataDir);
    if (!mine) {
      governed = null;
      return thaw();
    }
    governed = groupId;
    if (await (await election(groupId)).leased()) { graceUntil = 0; return thaw(); }
    if (clock.mono() < graceUntil) return;
    return freeze();
  }
  const governSoon = () => { governing = governing.then(govern).catch((error) => log(`group: ${error.message}`)); return governing; };

  async function tick() {
    const groups = await member.groups.ids();
    // Without a group, a computer pays nothing for this, not even an identity.
    if (!groups.length && !governed && !frozen) return;
    const identity = await member.identity();
    for (const groupId of groups) {
      const list = await member.groups.current(groupId);
      if (!list?.auto || !memberOf(list, identity.id)) continue;
      void (await election(groupId)).tick().catch((error) => log(`group: ${error.message}`));
    }
    await governSoon();
  }

  /** Asked by another member: a heartbeat, or a vote. */
  async function receive(groupId, request) {
    const held = await member.held(groupId);
    const identity = await member.identity();
    const asking = memberOf(held, String(request.headers["x-noyau-member"] || ""));
    if (!proven(request.headers, asking, { method: "POST", url: request.originalUrl, to: identity.id, body: request.bodyHash || bodyHash("") })) throw new PeerError(403, "not-a-member", "This machine is not a member of the group.");
    const message = request.body || {};
    if (!["heartbeat", "preVote", "vote", "handback"].includes(message.type) || !Number.isSafeInteger(message.epoch) || !Number.isSafeInteger(message.version)) throw new PeerError(400, "bad-request", "Invalid message.");
    const reply = await (await election(held.groupId)).handle(asking.id, message);
    if (reply?.granted && message.type === "vote") return { ...reply, proof: identity.sign(voteOf(held.groupId, message.epoch, asking.id, identity.id)) };
    return reply || {};
  }

  /** The group this machine leads, or null. */
  async function led() {
    const { groupId } = await source.saved();
    const list = groupId && await member.groups.current(groupId);
    return list && list.activeId === (await member.identity()).id && !await standbyState(dataDir) ? list : null;
  }

  /** What the screen says: whether it can be turned on, and why not. */
  async function state() {
    const list = await led();
    if (!list) return null;
    const reason = list.members.length < 3 ? "voters" : process.platform === "win32" || !await restartable() ? "service" : null;
    return { on: Boolean(list.auto), frozen, reason, voters: list.members.length };
  }

  /** The owner turns it on or off. */
  async function set(on) {
    const list = await led();
    if (!list) throw new PeerError(409, "not-active", "Only the active computer of a group can do this.");
    if (await takeoverPending(dataDir)) throw new PeerError(409, "unfinished", "The last takeover is not finished. Restart Noyau first.");
    await syncGroup(source);
    if (on) {
      const now = await state();
      if (now.reason === "voters") throw new PeerError(409, "voters", "Automatic takeover needs three computers or more.");
      if (now.reason === "service") throw new PeerError(409, "service", "Automatic takeover needs Noyau installed as a service.");
      const identity = await member.identity();
      const silent = (await member.askAll(await member.held(list.groupId), 4000)).filter((item) => !item.answer);
      if (silent.length) throw new PeerError(409, "unreachable", `${silent.map((item) => item.item.name).join(", ")} does not answer. Turn it on when every computer is reachable.`);
      graceUntil = clock.mono() + times.lease;
      await setAuto(source, identity, true);
    } else {
      // Without a majority, turning it off is a decision like a takeover: above every vote this machine can learn of.
      const identity = await member.identity();
      const answers = await member.askAll(list, 4000);
      const above = governed && elections.get(governed)?.valid() ? 0
        : Math.max((await readVote(dataDir, list.groupId))?.votedEpoch || 0, ...answers.map((item) => item.answer?.voted || 0), list.epoch);
      if (!await led()) throw new PeerError(409, "not-active", "Another computer took over since.");
      await setAuto(source, identity, false, { above });
    }
    await governSoon();
    const held = await member.held(list.groupId);
    const { told } = await source.saved();
    return { unreached: held.members.filter((item) => item.id !== held.activeId && told[item.id] !== held.version).map((item) => item.name) };
  }

  let timer = null;
  return {
    tick, receive, state, set,
    frozen: () => frozen,
    start(every = 1_000) {
      let busy = false;
      timer ||= setInterval(() => { if (busy) return; busy = true; void tick().catch((error) => log(`group: ${error.message}`)).finally(() => { busy = false; }); }, every);
      timer.unref();
    },
    stop() { clearInterval(timer); timer = null; },
  };
}
