// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { sessionByAnyId } from "./session-identity.js";

const sessions = [
  { id: "s1", agentId: "agent-1", agentAliases: ["old-1"] },
  { id: "s2", migratedFrom: "before-2", agentAliases: ["shared"] },
  { id: "s3", name: "s9", agentAliases: ["shared"] },
];

test("an agent is found by its id, its identity or a former id, never by name or when two answer", () => {
  assert.deepEqual(["s1", "agent-1", "old-1", "before-2"].map((id) => sessionByAnyId(sessions, id)?.id), ["s1", "s1", "s1", "s2"]);
  for (const id of ["shared", "s9", "gone", "", null]) assert.equal(sessionByAnyId(sessions, id), null);
});
