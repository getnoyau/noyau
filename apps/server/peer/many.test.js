// SPDX-License-Identifier: AGPL-3.0-only
// Any number of paired machines: many sources on one keeper, one source with several keepers, one of which hangs.
import assert from "node:assert/strict";
import test from "node:test";
import { peerWorld, until } from "../test-support/peer-world.js";
import { ChangeWatch } from "./change.js";
import { PeerSchedule } from "./schedule.js";

test("one keeper receives more than five sources, and each copy restores", { timeout: 120_000 }, async (t) => {
  const world = await peerWorld(t);
  const home = await world.keeper("home", { freeBytes: async () => 1_000_000 * 1024 * 1024 });
  const sources = [];
  for (let i = 1; i <= 7; i += 1) {
    const from = await world.source(`laptop-${i}`);
    sources.push({ from, pairing: await world.pair(from, home) });
  }
  await Promise.all(sources.map(async ({ from, pairing }) => assert.equal(await from.source.run(pairing.id), true, (await from.source.status()).destinations[0].lastError?.message)));
  for (const { from, pairing } of sources) await world.restored(from, home, pairing);
});

test("a keeper that hangs does not hold back the copies to the others", { timeout: 120_000 }, async (t) => {
  const world = await peerWorld(t);
  const from = await world.source("laptop");
  const keepers = [];
  for (const name of ["hung", "nas", "desk", "attic"]) {
    const to = await world.keeper(name);
    keepers.push({ to, pairing: await world.pair(from, to) });
  }
  const [hung, ...others] = keepers;
  hung.to.hanging = true;
  t.after(() => hung.to.release());
  const schedule = new PeerSchedule({ source: from.source, watch: new ChangeWatch({ list: async () => [] }), battery: async () => false, short: async () => false, slowMs: 200 });
  void schedule.tick();
  const destinations = async () => (await from.source.status()).destinations;
  await until(async () => (await destinations()).filter((item) => item.last).length === others.length, 20_000);
  for (const { to, pairing } of others) await world.restored(from, to, pairing);
  assert.ok((await destinations()).find((item) => item.id === hung.pairing.id).progress, "the hung one is still shown as running");
  hung.to.release();
  await schedule.idle();
  await world.restored(from, hung.to, hung.pairing);
});

test("several copies at once stay within the bound", { timeout: 120_000 }, async (t) => {
  const world = await peerWorld(t);
  const from = await world.source("laptop");
  const keepers = [];
  for (let i = 1; i <= 6; i += 1) {
    const to = await world.keeper(`k${i}`);
    await world.pair(from, to);
    to.hanging = true;
    keepers.push(to);
  }
  t.after(() => keepers.forEach((to) => to.release()));
  const schedule = new PeerSchedule({ source: from.source, watch: new ChangeWatch({ list: async () => [] }), battery: async () => false, short: async () => false, slowMs: 50 });
  void schedule.tick();
  await until(() => from.source.running.size === 4);
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(from.source.running.size, 4, "never more, however long they last");
  assert.equal((await from.source.status()).destinations.filter((item) => item.queued).length, 2);
  keepers.forEach((to) => to.release());
  await schedule.idle();
  assert.equal((await from.source.status()).destinations.filter((item) => item.last).length, 6);
});
