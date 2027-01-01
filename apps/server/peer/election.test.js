// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { simulate } from "../test-support/election-sim.js";
import { createElection } from "./election.js";

const SEEDS = Number(process.env.NOYAU_ELECTION_SEEDS) || 25;

test("with every machine reachable, the active one keeps its lease and nobody else is elected", async () => {
  const report = await simulate({ seed: 1, faults: false, minutes: 15 });
  assert.deepEqual([report.violations, report.elections, report.leasedAtEnd, report.epoch], [[], 0, 1, 1]);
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
