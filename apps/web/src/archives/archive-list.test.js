// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { drawnGroups, findArchives, groupArchives } from "./archive-list.js";

const NOW_MS = new Date(2027, 0, 8, 15).getTime();
const daysAgo = (days) => new Date(NOW_MS - days * 86_400_000).toISOString();
const projects = new Map([["atlas", { id: "atlas", name: "Atlas Réservation" }], ["orbit", { id: "orbit", name: "Orbit" }]]);
const archives = [
  { id: "a", name: "Revue de l’été", assistant: "claude", projectId: "atlas", archivedAt: daysAgo(40) },
  { id: "b", name: "Banner", assistant: "codex", projectId: "orbit", description: "Résumé of the launch", archivedAt: daysAgo(0) },
  { id: "c", name: "Loose", assistant: "claude", projectId: "deleted-project", archivedAt: daysAgo(3) },
  { id: "d", name: "Tests", assistant: "claude", projectId: "atlas", archivedAt: daysAgo(6) },
];
const find = (options) => findArchives(archives, { projects, engineLabel: (id) => (id === "codex" ? "Codex" : "Claude Code"), ...options }).map((item) => item.id).join("");

test("an archived agent is found by name, project, engine or description, whatever the accents and case", () => {
  assert.equal(find({ query: "ETE" }), "a");
  assert.equal(find({ query: "reservation tests" }), "d");
  assert.equal(find({ query: "codex resume" }), "b");
  assert.equal(find({ query: "nothing" }), "");
  assert.equal(find({ project: "atlas", query: "claude" }), "ad");
  assert.equal(find({ project: "none" }), "c");
  assert.equal(find({ engine: "codex" }), "b");
});

test("groups keep every archive, by project or by date, and a limit says how many are left", () => {
  const shape = (groups) => groups.map((group) => `${group.id}:${group.archives.map((item) => item.id).join("")}`);
  assert.deepEqual(shape(groupArchives(archives, "project", projects, NOW_MS)), ["orbit:b", "atlas:da", "none:c"]);
  const byDate = groupArchives(archives, "date", projects, NOW_MS);
  assert.deepEqual(shape(byDate), ["today:b", "week:cd", "older:a"]);
  const { drawn, hidden } = drawnGroups(byDate, (id) => id !== "today", 2);
  assert.deepEqual(drawn.map((group) => group.rows.length), [0, 2, 0]);
  assert.equal(hidden, 1);
});
