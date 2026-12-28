// SPDX-License-Identifier: AGPL-3.0-only
// A simulated group for peer/election.js: machines with clocks of their own, a network that cuts, delays and loses
// messages, machines that sleep and restart, and an owner who presses "Take over" at the wrong moment. Seeded, so that
// a failure comes back.
import { createElection, TIMES } from "../peer/election.js";

const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const settle = () => new Promise((done) => setImmediate(done));
const outranks = (a, b) => a.epoch > b.epoch || (a.epoch === b.epoch && a.activeId !== b.activeId && ((a.by === "owner") - (b.by === "owner") || a.activeId.localeCompare(b.activeId)) > 0);

/** After the faults, time for an election and a restore before the lease must never be missing again. */
const SETTLED_MS = 4 * 60_000;

export async function simulate({ seed, size = 3, minutes = 20, faults = true, manual = false, failing = false, calmFor = 8, times = TIMES }) {
  const random = seeded(seed);
  const between = (a, b) => a + random() * (b - a);
  let now = 0, order = 0;
  const queue = [];
  const at = (delay, run) => { const event = { time: now + delay, order: order++, run }; let i = queue.length; while (i && (queue[i - 1].time < event.time || (queue[i - 1].time === event.time && queue[i - 1].order < event.order))) i -= 1; queue.splice(i, 0, event); };
  const ids = Array.from({ length: size }, (_, i) => `m${i}`);
  const cuts = new Set();
  const report = { violations: [], elections: 0, manual: 0, leasedAtEnd: 0, gaps: 0 };
  const nodes = ids.map((id) => ({ id, mono: between(0, 1e6), booted: between(0, 1e9), skew: between(-3600e3, 3600e3), rate: between(0.99, 1.01), asleep: false, at: 0,
    list: { epoch: 1, version: 1, activeId: "m0", by: "owner", auto: true, voters: ids, takers: ids }, kept: null, election: null }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  // The monotonic clock stops while a machine sleeps; the wall clock does not.
  const advance = (node) => { if (!node.asleep) node.mono += (now - node.at) * node.rate; node.at = now; };
  const linked = (a, b) => !cuts.has(`${a}|${b}`) && !byId.get(a).asleep && !byId.get(b).asleep;
  const adopt = (node, list) => { if (outranks(list, node.list) || (list.epoch === node.list.epoch && list.activeId === node.list.activeId && list.version > node.list.version)) node.list = { ...list }; };

  function load(node) {
    const life = {};
    node.life = life;
    node.election = createElection({
      id: node.id, times, random,
      group: () => node.list, enabled: () => node.list.auto, copy: () => ({ epoch: 1, number: 5 }),
      load: () => node.kept, save: (kept) => { node.kept = { ...kept }; },
      clock: { mono: () => { advance(node); return node.mono; }, wall: () => now + node.skew,
        // Counts the sleep, whatever the wall clock is set to; whole seconds, as some systems give it.
        up: () => Math.floor((node.booted + now * node.rate) / 1000) * 1000 },
      // Answered, lost, or given up on after a time, as a real request is.
      send: (to, message) => new Promise((resolve) => {
        const list = { ...node.list };
        let answered = false;
        const done = (value) => { if (!answered && node.life === life) { answered = true; resolve(value); } };
        at(4000, () => done(null));
        const delay = () => (faults && random() < 0.05 ? between(5_000, 60_000) : between(5, 400));
        if (faults && random() < 0.05) return;
        at(delay(), async () => {
          const peer = byId.get(to);
          if (!linked(node.id, to)) return;
          if (message.type === "heartbeat") adopt(peer, list);
          const reply = await peer.election.handle(node.id, message);
          const mine = { ...peer.list };
          if (!(faults && random() < 0.05)) at(delay(), () => { if (linked(to, node.id)) { if (reply && reply.epoch > message.epoch) adopt(node, mine); done(reply); } });
        });
      }),
      // The data is restored and the machine restarts before it signs the list: its voters are told to wait.
      onElected: (epoch) => {
        report.elections += 1;
        // Elected, and the restore does not go through: the lead is given up, then or after a while.
        if (failing && now < calm && random() < 0.5) return void at(between(0, 90_000), () => { if (node.life === life) void node.election.resign(); });
        node.election.busy(120_000);
        at(between(1_000, 90_000), () => {
          if (node.life !== life || node.list.epoch >= epoch) return;
          node.list = { ...node.list, epoch, version: node.list.version + 1, activeId: node.id, by: "election" };
          node.election.busy(0);
        });
      },
    });
  }
  for (const node of nodes) load(node);
  const tick = (node) => at(between(900, 1100), () => { if (!node.asleep) void node.election.tick(); tick(node); });
  nodes.forEach(tick);

  const end = minutes * 60_000;
  const calm = end - calmFor * 60_000;
  const fault = () => at(between(2_000, 40_000), () => {
    if (now >= calm) { cuts.clear(); for (const node of nodes) { advance(node); node.asleep = false; } return; }
    const node = nodes[Math.floor(random() * size)];
    const kind = Math.floor(random() * (manual ? 7 : 6));
    if (kind === 0) { for (const other of ids) if (other !== node.id) { cuts.add(`${node.id}|${other}`); cuts.add(`${other}|${node.id}`); } }
    else if (kind === 1) { const other = ids[Math.floor(random() * size)]; cuts.add(`${node.id}|${other}`); }
    else if (kind === 2) cuts.clear();
    else if (kind === 3) { advance(node); node.asleep = true; at(between(1_000, 200_000), () => { advance(node); node.asleep = false; }); }
    else if (kind === 4) load(node);
    else if (kind === 5) node.skew += between(-120_000, 120_000);
    else if (!node.asleep) {
      // The owner presses "Take over" here: above every epoch this machine can see, without a vote, automatic mode off.
      const seen = nodes.filter((other) => linked(node.id, other.id) || other === node).flatMap((other) => [other.list.epoch, other.kept?.votedEpoch || 0]);
      node.list = { ...node.list, epoch: Math.max(...seen) + 1, version: node.list.version + 1, activeId: node.id, by: "owner", auto: false };
      report.manual += 1;
    }
    fault();
  });
  if (faults) fault();
  // A manual takeover turns automatic mode off; the owner turns it on again from the active machine.
  const turnOn = () => at(between(60_000, 200_000), () => {
    const active = nodes.find((node) => node.list.activeId === node.id && !node.list.auto && !node.asleep);
    if (active && nodes.every((other) => other === active || (linked(active.id, other.id) && linked(other.id, active.id)))) {
      active.list = { ...active.list, auto: true, version: active.list.version + 1 };
      for (const other of nodes) adopt(other, active.list);
    }
    turnOn();
  });
  if (manual) turnOn();

  while (queue.length && queue.at(-1).time <= end) {
    const event = queue.pop();
    now = event.time;
    await event.run();
    await settle();
    const leased = [];
    for (const node of nodes) if (!node.asleep && node.list.auto && await node.election.leased()) leased.push(node);
    if (leased.length > 1) report.violations.push({ now, leased: leased.map((node) => `${node.id}@${node.list.epoch}`) });
    report.leasedAtEnd = leased.length;
    if (now >= calm + SETTLED_MS && !leased.length) report.gaps += 1;
  }
  report.epoch = Math.max(...nodes.map((node) => node.list.epoch));
  report.active = new Set(nodes.map((node) => node.list.activeId)).size;
  return report;
}
