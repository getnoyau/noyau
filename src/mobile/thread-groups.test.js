// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { filterThreads, groupThreads, NO_PROJECT, threadSections, recentThreads } from "./thread-groups.js";

const at = (minutes) => new Date(Date.UTC(2026, 10, 26, 12) - minutes * 60000).toISOString();
const projects = [{ id: "a", name: "Atlas" }, { id: "o", name: "Orbit" }];
const sessions = [
  { id: "1", name: "Paiement", projectId: "a", project: { name: "Atlas" }, agentStatus: { state: "working" }, activityAt: at(1) },
  { id: "2", name: "Tests", projectId: "a", project: { name: "Atlas" }, agentStatus: { state: "waiting" }, activityAt: at(3) },
  { id: "3", name: "Facturation", projectId: "o", project: { name: "Orbit" }, agentStatus: { state: "available" }, activityAt: at(0) },
  { id: "4", name: "Terminal", projectId: null, agentStatus: { state: "available" }, activityAt: at(-5) },
  { id: "5", name: "Perf", projectId: "o", agentStatus: { state: "limited" }, activityAt: at(200), description: "temps de chargement" },
];

test("groupes par projet, le plus actif d'abord, sans projet en dernier", () => {
  const groups = groupThreads(sessions, projects);
  assert.deepEqual(groups.map((group) => group.id), ["o", "a", NO_PROJECT]);
  assert.deepEqual(groups[1].sessions.map((item) => item.id), ["1", "2"]);
});

test("filtre À traiter : attente, limite, erreur", () => {
  assert.deepEqual(filterThreads(sessions, { filter: "attention" }).map((item) => item.id), ["2", "5"]);
});

test("filtre Au travail et recherche dans la description", () => {
  assert.deepEqual(filterThreads(sessions, { filter: "working" }).map((item) => item.id), ["1"]);
  assert.deepEqual(filterThreads(sessions, { query: "CHARGEMENT" }).map((item) => item.id), ["5"]);
});

test("filtre par projet et sans projet", () => {
  assert.deepEqual(filterThreads(sessions, { project: "o" }).map((item) => item.id), ["3", "5"]);
  assert.deepEqual(filterThreads(sessions, { project: NO_PROJECT }).map((item) => item.id), ["4"]);
});

const NOW = Date.UTC(2026, 10, 26, 12);
const pinnedSet = sessions.map((item) => item.id === "5" ? { ...item, favorite: true } : item);

test("épinglés puis récents en tête, projets ensuite sans les épinglés", () => {
  const sections = threadSections(pinnedSet, { sort: "project", projects, now: NOW });
  // « Terminal » (sans projet) est dans Récents : le groupe « Sans projet » ne le répète pas.
  assert.deepEqual(sections.map((section) => section.id), ["pinned", "recent", "o", "a"]);
  assert.deepEqual(sections[0].sessions.map((item) => item.id), ["5"]);
  assert.equal(sections[1].sessions.length, 4);
  assert.ok(!sections.slice(2).some((section) => section.sessions.some((item) => item.id === "5")));
});

test("récents : un fil ouvert récemment passe devant un fil plus actif, cinq au plus", () => {
  const many = Array.from({ length: 8 }, (_, index) => ({ id: `r${index}`, name: `Fil ${index}`, activityAt: at(index * 10) }));
  const recent = recentThreads(many, { interactions: { r7: NOW + 1000 }, now: NOW });
  assert.equal(recent.length, 5);
  assert.equal(recent[0].id, "r7");
});

test("récents : les fils en pause ou réglés n'y figurent pas", () => {
  const snoozed = [{ id: "s", name: "Newsletter", activityAt: at(1), snoozedUntil: new Date(NOW + 3600000).toISOString(), snoozedAt: at(2) }, { id: "t", name: "Atlas", activityAt: at(5) }, { id: "u", name: "Orbit", activityAt: at(9), settledAt: at(3) }];
  assert.deepEqual(recentThreads(snoozed, { now: NOW }).map((item) => item.id), ["t"]);
});

test("tri Nom : liste A-Z sans section Récents en double du tri Récent", () => {
  const byName = threadSections(pinnedSet, { sort: "name", projects, now: NOW });
  assert.deepEqual(byName.at(-1).sessions.map((item) => item.name), ["Facturation", "Paiement", "Terminal", "Tests"]);
  const byRecent = threadSections(pinnedSet, { sort: "recent", projects, now: NOW });
  assert.deepEqual(byRecent.map((section) => section.id), ["pinned", "all"]);
  assert.equal(byRecent[1].sessions[0].id, "4");
});

test("tri État : à traiter, au travail, disponibles, réglés", () => {
  const settled = [...sessions, { id: "6", name: "SEO", activityAt: at(300), settledAt: at(100) }];
  const sections = threadSections(settled, { sort: "state", projects, now: NOW }).filter((section) => section.kind === "state");
  assert.deepEqual(sections.map((section) => section.id), ["state-attention", "state-working", "state-available", "state-settled"]);
  assert.deepEqual(sections[0].sessions.map((item) => item.id), ["2", "5"]);
});

test("un fil sans projet listé dans Récents n'est pas répété dans « Sans projet »", () => {
  const many = Array.from({ length: 8 }, (_, index) => ({ id: `m${index}`, name: `Fil ${index}`, projectId: index < 4 ? null : "a", activityAt: at(index * 10) }));
  const sections = threadSections(many, { sort: "project", projects, now: NOW });
  const loose = sections.filter((section) => section.id === "recent" || section.id === NO_PROJECT).flatMap((section) => section.sessions.map((item) => item.id));
  assert.equal(loose.filter((id) => ["m0", "m1", "m2", "m3"].includes(id)).length, 4);
  assert.equal(new Set(loose).size, loose.length);
  assert.equal(sections.find((section) => section.id === "a").sessions.length, 4);
});
