// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { groupSections } from "./settings-groups.js";

test("groupSections keeps the order of appearance and groups by group", () => {
  const groups = groupSections([
    { id: "general", group: "Compte" }, { id: "agents", group: "Agents" }, { id: "notifications", group: "Compte" }, { id: "machine" }, { title: "sans id" },
  ]);
  assert.deepEqual(groups.map((group) => [group.name, group.sections.map((section) => section.id)]), [["Compte", ["general", "notifications"]], ["Agents", ["agents"]], ["", ["machine"]]]);
  assert.deepEqual(groupSections(), []);
});
