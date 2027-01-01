// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import assert from "node:assert/strict";
import test from "node:test";
import { machines } from "../test-support/peer-machines.js";

/** An active computer, one that can take over and one that only keeps the copy: the third voter. */
async function three(t) {
  const world = await machines(t);
  const [a, b, c] = [await world.machine("atlas"), await world.machine("borea"), await world.machine("cass")];
  await world.fill(a);
  await world.pair(a, b);
  await world.pair(a, c, "keep");
  await a.formGroup();
  await a.copy();
  const id = async (box) => (await box.member.identity()).id;
  return { a, b, c, id };
}

test("an elected computer does not sign once another leads at its epoch", { timeout: 120_000 }, async (t) => {
  const { a, b, c } = await three(t);
  await a.auto.set(true);
  const groupId = (await a.group()).groupId;
  // Elected at epoch 2, but by then the owner had pressed on the third computer.
  await b.takeover.start(groupId, { elected: { epoch: 2, votes: [] } });
  const { signList } = await import("./group.js");
  const identity = await a.member.identity();
  const held = await a.group();
  const { sig: _sig, auto: _auto, ...body } = held;
  const manual = signList({ ...body, by: "owner", epoch: 2, version: held.version + 1 }, identity);
  await c.member.groups.set(manual);
  const { taken } = await b.restart({ beforeFinish: () => b.member.groups.accept(groupId, [manual]) });
  assert.equal(taken?.status, "superseded");
  assert.equal((await b.group()).activeId, identity.id);
  assert.ok(b.hold.held(), "what was restored does nothing on its own");
});
