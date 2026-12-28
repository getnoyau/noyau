// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { simulate } from "../test-support/election-sim.js";
import { createElection, TIMES } from "./election.js";

const SEEDS = Number(process.env.NOYAU_ELECTION_SEEDS) || 25;

test("with every machine reachable, the active one keeps its lease and nobody else is elected", async () => {
  const report = await simulate({ seed: 1, faults: false, minutes: 15 });
  assert.deepEqual([report.violations, report.elections, report.leasedAtEnd, report.epoch], [[], 0, 1, 1]);
});

test("never two leases at once, whatever is cut, delayed, asleep or restarted, and one comes back once it stops", { timeout: 600_000 }, async () => {
  let elections = 0;
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    for (const size of [3, 5]) {
      const report = await simulate({ seed: seed * 10 + size, size });
      assert.deepEqual(report.violations, [], `seed ${seed}, ${size} machines`);
      assert.equal(report.leasedAtEnd, 1, `seed ${seed}, ${size} machines: no active once the network is back`);
      assert.equal(report.gaps, 0, `seed ${seed}, ${size} machines: the lease comes and goes once the network is back`);
      elections += report.elections;
    }
  }
  assert.ok(elections > SEEDS, `the simulation replaced the active ${elections} times`);
});

test("with the owner taking over by hand in the middle of elections, two leases still never overlap", { timeout: 600_000 }, async () => {
  let manual = 0;
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const report = await simulate({ seed: seed * 7, manual: true });
    assert.deepEqual(report.violations, [], `seed ${seed}`);
    manual += report.manual;
  }
  assert.ok(manual > SEEDS);
});

test("the simulation does see two leases when a voter does not wait longer than the lease", { timeout: 600_000 }, async () => {
  let found = 0;
  for (let seed = 1; seed <= SEEDS && !found; seed += 1) found += (await simulate({ seed, times: { ...TIMES, quiet: 8_000, spread: 3_000 } })).violations.length;
  assert.ok(found > 0);
});

test("a wall clock set back by as long as the machine slept does not revive its lease", async () => {
  const time = { mono: 0, wall: 1_000_000, up: 5_000_000 };
  const election = createElection({ id: "a", group: () => ({ epoch: 1, version: 1, activeId: "a", voters: ["a", "b", "c"], takers: ["a", "b", "c"] }),
    load: () => null, save: () => {}, send: async () => ({ ok: true, epoch: 1, version: 1 }),
    clock: { mono: () => time.mono, wall: () => time.wall, up: () => time.up } });
  await election.tick();
  await new Promise((done) => setImmediate(done));
  assert.equal(await election.leased(), true);
  // Two minutes asleep, during which the clock was also set two minutes back.
  time.up += 120_000;
  assert.equal(await election.leased(), false);
});

test("a machine left above the others by a vote it lost neither breaks the active's lease nor stays outside", { timeout: 600_000 }, async () => {
  for (const [seed, size, minutes, calmFor, failing] of [[700009, 5, 52, 40], [700147, 5, 52, 40], [2243, 3, 20, 8], [5790, 5, 20, 8, true]]) {
    const report = await simulate({ seed, size, minutes, calmFor, failing });
    assert.deepEqual([report.violations, report.gaps], [[], 0], `seed ${seed}`);
  }
});

test("the stuck voter counts again: the active renews its lead above its epoch", async () => {
  const kept = {}, elections = {}, ids = ["a", "b", "c"];
  let time = 0;
  const list = { epoch: 2, version: 1, activeId: "a", voters: ids, takers: ids };
  // b stored its own vote for epoch 3 and never won.
  kept.b = { votedEpoch: 3, votedFor: "b", won: false };
  for (const id of ids) {
    elections[id] = createElection({ id, group: () => list, copy: () => ({ epoch: 1, number: 1 }), load: () => kept[id] || null, save: (next) => { kept[id] = next; },
      send: async (to, message) => elections[to].handle(id, message), clock: { mono: () => time, wall: () => time, up: () => time } });
  }
  const turn = async () => { await elections.a.tick(); for (let i = 0; i < 20; i += 1) await new Promise((done) => setImmediate(done)); time += 5_000; };
  for (let i = 0; i < 6; i += 1) await turn();
  assert.deepEqual([await elections.a.leased(), kept.a.votedEpoch, kept.a.won, kept.b.votedEpoch, kept.c.votedEpoch], [true, 4, true, 4, 4]);
});

test("a leader replaced without knowing it cannot renew its way back", async () => {
  const kept = { a: null }, ids = ["a", "b", "c"];
  let time = 100_000;
  const list = { epoch: 1, version: 1, activeId: "a", voters: ids, takers: ids };
  const elections = Object.fromEntries(ids.map((id) => [id, createElection({ id, group: () => list, copy: () => ({ epoch: 1, number: 9 }), load: () => kept[id] || null, save: (next) => { kept[id] = next; },
    send: async (to, message) => elections[to].handle(id, message), clock: { mono: () => time, wall: () => time, up: () => time } })]));
  // c voted for another at epoch 2 and has heard nobody since it restarted, long ago.
  kept.c = { votedEpoch: 2, votedFor: "b", won: false };
  time += 100_000;
  assert.equal((await elections.c.handle("a", { type: "vote", epoch: 3, version: 1, renew: true, copy: { epoch: 3, number: 0 } })).granted, false);
  // Once it follows a leader, that one may.
  await elections.c.handle("a", { type: "heartbeat", epoch: 2, version: 1 });
  assert.equal((await elections.c.handle("a", { type: "vote", epoch: 3, version: 1, renew: true, copy: { epoch: 3, number: 0 } })).granted, true);
});

test("an elected machine that cannot take over gives the lead back, and there is an active again", { timeout: 600_000 }, async () => {
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    for (const size of [3, 5]) {
      const report = await simulate({ seed: seed * 13 + size, size, failing: true });
      assert.deepEqual([report.violations, report.leasedAtEnd, report.gaps], [[], 1, 0], `seed ${seed}, ${size} machines`);
    }
  }
});
