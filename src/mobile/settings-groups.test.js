// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { groupSections } from "./settings-groups.js";

test("groupSections garde l'ordre d'apparition et regroupe par group", () => {
  const groups = groupSections([
    { id: "general", group: "Compte" }, { id: "agents", group: "Agents" }, { id: "notifications", group: "Compte" }, { id: "machine" }, { title: "sans id" },
  ]);
  assert.deepEqual(groups.map((group) => [group.name, group.sections.map((section) => section.id)]), [["Compte", ["general", "notifications"]], ["Agents", ["agents"]], ["", ["machine"]]]);
  assert.deepEqual(groupSections(), []);
});
