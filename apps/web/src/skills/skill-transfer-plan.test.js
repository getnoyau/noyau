// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { canReceiveSkill, freeName, planTransfer } from "./skill-transfer-plan.js";

const ref = { scope: "agent:a1", root: 0, name: "deploy" };

test("a skill moves or copies to a scope that has no skill of that name", () => {
  const plan = planTransfer({ ref, to: { id: "global", skills: [{ root: 0, name: "review" }] } });
  assert.equal(plan.canMove, true);
  assert.equal(plan.isNameTaken, false);
  assert.equal(plan.suggestedName, "deploy");
});

test("a name is taken only in the folder it goes to", () => {
  const to = { id: "project:p1", skills: [{ root: 1, name: "deploy" }, { root: 1, name: "deploy-copy" }] };
  assert.equal(planTransfer({ ref, to, toRoot: 0 }).isNameTaken, false);
  assert.equal(planTransfer({ ref, to, toRoot: 1 }).suggestedName, "deploy-copy-2");
});

test("a link, or a skill already there, can only be copied", () => {
  assert.equal(planTransfer({ ref, linked: "global", to: { id: "global", skills: [] } }).canMove, false);
  const here = { id: "agent:a1", skills: [{ root: 0, name: "deploy" }] };
  assert.deepEqual([planTransfer({ ref, to: here }).isSamePlace, planTransfer({ ref, to: here }).canMove], [true, false]);
  assert.equal(planTransfer({ ref, to: here, toRoot: 1 }).canMove, true);
});

test("suggested names stay within the length the server accepts", () => {
  assert.equal(freeName("a".repeat(64), new Set()).length, 64);
});

test("the trash and read-only scopes receive nothing", () => {
  assert.equal(canReceiveSkill({ kind: "agent" }), true);
  assert.equal(canReceiveSkill({ kind: "global", readOnly: true }), false);
  assert.equal(canReceiveSkill({ kind: "trash" }), false);
  assert.equal(canReceiveSkill(undefined), false);
});
