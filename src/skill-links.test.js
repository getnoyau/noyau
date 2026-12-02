// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { findSkill, playbooksUsing } from "./skill-links.js";

const DATA = {
  scopes: [
    { id: "project:p1", kind: "project", skills: [{ name: "release", root: "/p1" }, { name: "only-p1", root: "/p1" }] },
    { id: "project:p2", kind: "project", skills: [{ name: "only-p2", root: "/p2" }] },
    { id: "agent:a1", kind: "agent", skills: [{ name: "agent-only", root: "/a1" }] },
    { id: "account:claude-1", kind: "account", skills: [{ name: "release", root: "/acc" }] },
    { id: "global", kind: "global", skills: [{ name: "release", root: "/g" }] },
  ],
};

test("findSkill prefers global, then accounts, then the selected project only", () => {
  assert.deepEqual(findSkill(DATA, "release", "p1"), { scope: "global", root: "/g", name: "release" });
  assert.deepEqual(findSkill(DATA, "only-p1", "p1"), { scope: "project:p1", root: "/p1", name: "only-p1" });
  assert.equal(findSkill(DATA, "only-p2", "p1"), null);
  assert.equal(findSkill(DATA, "agent-only", "p1"), null);
  assert.equal(findSkill(null, "release"), null);
});

test("playbooksUsing lists the cards that declare the skill", () => {
  const catalog = [{ id: "a", skills: [{ name: "x" }] }, { id: "b" }, { id: "c", skills: [{ name: "y" }, { name: "x" }] }];
  assert.deepEqual(playbooksUsing(catalog, "x").map((card) => card.id), ["a", "c"]);
  assert.deepEqual(playbooksUsing(undefined, "x"), []);
});
