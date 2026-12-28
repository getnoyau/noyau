// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Who is active, when a group may replace it on its own: the vote, pre-vote and lease of Raft, without its replicated
// log (the data travels as copies). The term is the group's epoch. No I/O of its own: clocks, storage and messages are
// given to it, so that a simulated network can try it against cuts, delays, sleep and restarts.
//
// The rule everything rests on: an active machine counts its lease from the moment it SENT the message a majority
// answered, and a voter grants nothing until `quiet` after it RECEIVED one. `quiet` is longer than the lease, and any two
// majorities share a voter, so two leases never overlap. A manual takeover is outside it: a person decided.
//
// A higher epoch that nobody won does not end a lease: whoever does win took a majority's votes, each voter of it having
// been quiet longer than the lease, so the old lease died first. But the machine left above that epoch must count again:
// the leader then renews its lead above it, by a real vote. A voter gives that one at once, only to the machine it
// follows, since no other lease rests on it, and nobody else gives it: a leader replaced without knowing would otherwise
// take the lead back with old data.
//
// A winner that cannot take over, its restore failed, gives its epoch back to the active: it wrote that it leads no
// longer before saying so, nobody else was elected at that epoch, and those that voted would otherwise leave the active
// stopped. It goes to one machine only, the active of the list it was won under, written down with the win: offered to
// whoever is active later, one epoch could get two leaders. An active with an older list does not take it: it was
// replaced meanwhile.
//
// Three clocks, since none is enough alone: `mono` stops while a machine sleeps, and `wall` can be set back by as much as
// it slept. `up` (os.uptime) counts the sleep and ignores the clock's settings, to the second only on some systems.

export const TIMES = Object.freeze({ heartbeat: 5_000, lease: 30_000, quiet: 45_000, spread: 15_000 });

/**
 * @typedef {{ mono: () => number, wall: () => number, up: () => number }} Clock
 * @typedef {{ mono: number, wall: number, up: number }} Instant
 * @typedef {{ epoch: number, number: number }} Copy
 * @typedef {{ epoch: number, version: number, activeId: string, voters: string[], takers: string[] }} Group
 * @typedef {{ votedEpoch: number, votedFor: string | null, won: boolean, keeps?: number, from?: string, gave?: string, given?: boolean }} Kept
 *   `keeps`: the epoch a leader goes on leading under while it asks to be renewed above it. `from`: the active when this
 *   epoch was won. `gave`: won, not taken, and given back to that one. `given`: received back
 */

/**
 * @param {{ id: string, group: () => Group | null | Promise<Group | null>, copy?: () => Copy | null | Promise<Copy | null>,
 *   load: () => Promise<Kept | null> | Kept | null, save: (kept: Kept) => Promise<any> | any,
 *   send: (to: string, message: any) => Promise<any>, clock: Clock, random?: () => number,
 *   enabled?: () => boolean | Promise<boolean>, times?: typeof TIMES,
 *   onElected?: (epoch: number, votes: { from: string, proof: any }[]) => any, onBehind?: (peer: string, epoch: number) => any }} options
 */
export function createElection({ id, group, copy = () => null, load, save, send, clock, random = Math.random, enabled = () => true, times = TIMES, onElected = () => {}, onBehind = () => {} }) {
  /** @type {Kept | null} */
  let kept = null;
  const now = () => ({ mono: clock.mono(), wall: clock.wall(), up: clock.up() });
  // Elapsed since `at`: the lease takes the longest of the clocks, so that it ends early after a sleep or a clock
  // set forward; the voter takes the shortest, so that it never votes early.
  const longest = (at) => Math.max(clock.mono() - at.mono, clock.wall() - at.wall, clock.up() - at.up + 1_000);
  const shortest = (at) => Math.min(clock.mono() - at.mono, clock.wall() - at.wall);
  // A machine that just started does not know what it heard before: it waits like one that just heard the active.
  let heard = now();
  let holdFor = /** @type {number} */ (times.quiet);
  /** @type {Instant | null} */
  let leaseFrom = null;
  /** @type {Instant | null} */
  let sent = null;
  // Its own tries to be elected are spaced apart from that: trying never shortens what it owes as a voter.
  let wait = times.quiet + random() * times.spread;
  /** @type {Instant | null} */
  let tried = null;
  let campaigning = false;
  /** Whose lead this machine last answered or voted for. Forgotten by a restart. @type {string | null} */
  let followed = null;
  /** The highest epoch a voter refused a heartbeat with. */
  let above = 0;
  /** When the epoch given back was last offered to the active, and whether it took it. */
  let offered = null;
  let taken = false;
  let busyFor = 0;
  /** @type {Promise<any>} */
  let waiting = Promise.resolve();
  /** One decision at a time: a vote is on disk before the next message is read. @returns {Promise<any>} */
  const serial = (work) => { const done = waiting.then(work, work); waiting = done.then(() => {}, () => {}); return done; };

  const state = async () => (kept ||= (await load()) || { votedEpoch: 0, votedFor: null, won: false });
  const store = async (next) => { await save(next); kept = next; };
  const epochNow = (list, mine) => Math.max(list.epoch, mine.votedEpoch);
  /** Active by the list, just elected and not yet signing it, or renewing its lead. */
  const leads = (list, mine) => (list.activeId === id && list.epoch >= mine.votedEpoch) || (mine.won && mine.votedFor === id && mine.votedEpoch > list.epoch)
    || Boolean(mine.keeps && mine.votedFor === id && mine.keeps >= list.epoch)
    // Received back: only while the list still names this machine.
    || Boolean(mine.given && mine.votedFor === id && list.activeId === id);
  const leadEpoch = (list, mine) => (mine.keeps && !mine.won ? mine.keeps : epochNow(list, mine));
  const majority = (voters, count) => voters.length >= 3 && count > voters.length / 2;
  const newer = (a, b) => Boolean(a) && (!b || a.epoch > b.epoch || (a.epoch === b.epoch && a.number > b.number));

  const valid = () => Boolean(leaseFrom) && longest(leaseFrom) < times.lease;

  async function handleNow(from, message) {
    const list = await group();
    if (!list || !(await enabled())) return null;
    const mine = await state();
    const current = epochNow(list, mine);
    if (message.type === "handback") {
      if (list.activeId !== id || message.epoch <= list.epoch || message.version > list.version) return { ok: false, epoch: current };
      if (message.epoch < mine.votedEpoch || (message.epoch === mine.votedEpoch && mine.votedFor !== from)) return { ok: false, epoch: current };
      await store({ votedEpoch: message.epoch, votedFor: id, won: false, given: true });
      followed = id;
      sent = null;
      return { ok: true, epoch: message.epoch };
    }
    if (message.type === "heartbeat") {
      if (message.epoch < current) return { ok: false, epoch: current };
      // A leader whose list is older than this one can never count it: it must not keep it waiting either.
      if (message.version < list.version) return { ok: false, epoch: current, version: list.version };
      // A higher epoch ends this machine's lead, however it was decided.
      if (message.epoch > list.epoch || from !== list.activeId) leaseFrom = null;
      if (message.epoch > mine.votedEpoch) await store({ votedEpoch: message.epoch, votedFor: from, won: false });
      heard = now();
      followed = from;
      tried = null;
      holdFor = Math.max(times.quiet, Math.min(Number(message.busyFor) || 0, 60 * 60_000));
      wait = holdFor + random() * times.spread;
      return { ok: true, epoch: message.epoch, version: list.version };
    }
    // Asked for a vote, or only whether it would give one.
    const refused = { granted: false, epoch: current };
    if (!list.voters.includes(id) || !list.takers.includes(from)) return refused;
    if (message.version < list.version) return refused;
    if (message.epoch <= current && !(message.type === "vote" && mine.votedEpoch === message.epoch && mine.votedFor === from)) return refused;
    // A lead is renewed by those following it, at once since it takes nothing from anyone, and by no one else.
    if (message.renew ? followed !== from : shortest(heard) < holdFor || valid()) return refused;
    if (newer(await copy(), message.copy)) return refused;
    if (message.type === "preVote") return { granted: true, epoch: current };
    await store({ votedEpoch: message.epoch, votedFor: from, won: false });
    // The one voted for gets the time to show itself, like an active heard from.
    heard = now();
    followed = from;
    tried = null;
    holdFor = times.quiet;
    wait = holdFor + random() * times.spread;
    return { granted: true, epoch: message.epoch };
  }

  /** The heartbeat of the machine that leads; its lease starts when it sent what a majority answered. */
  function beat(list, mine) {
    const at = now();
    sent = at;
    followed = id;
    const epoch = leadEpoch(list, mine);
    const acked = new Set(list.voters.includes(id) ? [id] : []);
    const count = () => { if (majority(list.voters, acked.size) && (!leaseFrom || at.mono > leaseFrom.mono)) leaseFrom = at; };
    count();
    for (const peer of list.voters.filter((item) => item !== id)) {
      void Promise.resolve(send(peer, { type: "heartbeat", epoch, version: list.version, busyFor })).then((reply) => {
        if (!reply) return;
        if (reply.epoch > epoch) { above = Math.max(above, reply.epoch); return void onBehind(peer, reply.epoch); }
        // A voter counts once it holds this list: two different sets of voters never each make a majority.
        if (reply.ok && reply.version === list.version) acked.add(peer);
        else if (reply.ok || reply.version > list.version) return void onBehind(peer, reply.epoch);
        count();
      }, () => {});
    }
  }

  /**
   * One round: every voter asked, resolved as soon as a majority granted, or when all answered.
   * @returns {Promise<{ from: string, proof: any }[] | null>}
   */
  function ask(list, message) {
    return new Promise((resolve) => {
      const votes = [];
      const own = list.voters.includes(id);
      const others = list.voters.filter((item) => item !== id);
      let left = others.length;
      if (!left) return resolve(null);
      let done = false;
      const finish = (value) => { if (!done) { done = true; resolve(value); } };
      for (const peer of others) {
        void Promise.resolve(send(peer, message)).then((reply) => {
          if (reply?.granted) votes.push({ from: peer, proof: reply.proof });
          else if (reply?.epoch > message.epoch) void onBehind(peer, reply.epoch);
          if (majority(list.voters, votes.length + (own ? 1 : 0))) finish(votes);
        }, () => {}).finally(() => { left -= 1; if (!left) finish(majority(list.voters, votes.length + (own ? 1 : 0)) ? votes : null); });
      }
    });
  }

  /** To lead, or with `renew` to go on leading above an epoch a voter is stuck at. */
  async function campaign(list, mine, renew = false) {
    const keeps = renew ? leadEpoch(list, mine) : 0;
    // A leader's data is what every copy comes from: it has no copy to compare.
    const held = renew ? { epoch: Math.max(above, epochNow(list, mine)) + 1, number: 0 } : await copy();
    if (!held) return;
    const epoch = renew ? held.epoch : epochNow(list, mine) + 1;
    const message = { epoch, version: list.version, copy: { epoch: held.epoch, number: held.number }, ...(renew ? { renew: true } : {}) };
    if (!await ask(list, { type: "preVote", ...message })) return;
    const at = now();
    // Its own vote first, on disk: it gives no other one for this epoch.
    const mineNow = await serial(async () => {
      const latest = await state();
      if (latest.votedEpoch >= epoch || (renew ? followed !== id || !leads(list, latest) : shortest(heard) < holdFor)) return false;
      await store({ votedEpoch: epoch, votedFor: id, won: false, ...(renew ? { keeps, from: latest.from } : {}) });
      followed = id;
      return true;
    });
    if (!mineNow) return;
    const votes = await ask(list, { type: "vote", ...message });
    if (!votes) return;
    const won = await serial(async () => {
      const latest = await state();
      if (latest.votedEpoch !== epoch || latest.votedFor !== id || longest(at) >= times.lease) return false;
      await store({ votedEpoch: epoch, votedFor: id, won: true, from: renew ? latest.from : list.activeId });
      taken = false;
      leaseFrom = at;
      sent = null;
      above = 0;
      return true;
    });
    if (won && !renew) await onElected(epoch, votes);
  }

  return {
    /** A message from another member; the reply to give, or null. */
    handle: (from, message) => serial(() => handleNow(from, message)),
    /** Called about every second. */
    async tick() {
      const list = await group();
      if (!list || !(await enabled())) return;
      const mine = await state();
      if (leads(list, mine)) {
        if (!sent || longest(sent) >= times.heartbeat) beat(list, mine);
        if (above > leadEpoch(list, mine) && !campaigning && (!tried || shortest(tried) >= times.heartbeat)) {
          campaigning = true;
          tried = now();
          try { await campaign(list, mine, true); } finally { campaigning = false; }
        }
        return;
      }
      leaseFrom = null;
      above = 0;
      // Offered until the active takes it; after a restart, offered again, which changes nothing by then.
      if (mine.gave && mine.gave !== id && mine.votedFor === id && mine.votedEpoch > list.epoch && !taken && (!offered || shortest(offered) >= times.heartbeat)) {
        offered = now();
        void Promise.resolve(send(mine.gave, { type: "handback", epoch: mine.votedEpoch, version: list.version })).then((reply) => { taken ||= Boolean(reply?.ok); }, () => {});
      }
      if (campaigning || !list.takers.includes(id) || shortest(tried || heard) < wait || shortest(heard) < holdFor) return;
      campaigning = true;
      // The next try waits again, so that two candidates do not keep splitting the votes.
      tried = now();
      wait = times.spread / 3 + random() * times.spread;
      try { await campaign(list, mine); } finally { campaigning = false; }
    },
    /** Whether the lease is still fresh, read from the clocks at this instant. */
    valid,
    /** True while this machine may act as the active one. */
    async leased() {
      const list = await group();
      return Boolean(list) && leads(list, await state()) && valid();
    },
    /** The leader is away for a while (restoring, restarting): voters wait that long. */
    busy(ms) { busyFor = ms; sent = null; },
    /** Gives up a lead won but not taken, such as after a restore that failed. */
    async resign() {
      await serial(async () => { const mine = await state(); if (mine.won) await store({ votedEpoch: mine.votedEpoch, votedFor: mine.votedFor, won: false, gave: mine.from }); leaseFrom = null; });
    },
    kept: state,
  };
}
