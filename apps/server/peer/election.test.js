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
