// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { agentTeam, groupByTeam, memberLabel } from "./agent-teams.js";

test("team set or inferred from the name, alone if at least two members", () => {
  const list = [{ id: "a", name: "Atlas·api" }, { id: "b", name: "Orbit" }, { id: "c", name: "Atlas · web" }, { id: "d", name: "Vega·s1" }, { id: "e", name: "X", team: { id: "t1", name: "Audit" } }, { id: "f", name: "Y", team: { id: "t1", name: "Audit" } }];
  const items = groupByTeam(list);
  assert.deepEqual(items.map((item) => item.team ? `${item.team.name}:${item.team.sessions.map((s) => s.id).join("")}` : item.session.id), ["Atlas:ac", "b", "d", "Audit:ef"]);
  assert.equal(memberLabel(list[2], agentTeam(list[2])), "web");
  assert.equal(memberLabel(list[4], agentTeam(list[4])), "X");
  assert.equal(agentTeam({ name: "Helix Studio - auto" }), null);
});
