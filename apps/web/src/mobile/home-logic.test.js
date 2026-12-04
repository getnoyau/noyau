// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { engineUsed, homeAgents, homeCounts, homeLine, launchRequest, pickStored, promptName } from "./home-logic.js";

const at = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const agent = (id, state, minutes, extra = {}) => ({ id, assistant: "claude", agentStatus: { state }, activityAt: at(minutes), ...extra });

test("counts working agents and those waiting for an answer", () => {
  assert.deepEqual(homeCounts([agent("a", "working", 1), agent("b", "waiting", 2), agent("c", "limited", 3), agent("d", "available", 4), agent("e", "available", 5, { agentStatus: { state: "available", blocked: true } })]), { working: 1, waiting: 3 });
});

test("lists agents needing an answer first, then working ones, newest first", () => {
  const { active, items } = homeAgents([agent("w-old", "working", 30), agent("idle", "available", 1), agent("wait", "waiting", 20), agent("w-new", "working", 2)]);
  assert.equal(active, true);
  assert.deepEqual(items.map((item) => item.id), ["wait", "w-new", "w-old"]);
});

test("falls back to the latest agents, without terminals or archives", () => {
  const { active, items } = homeAgents([agent("old", "available", 50), agent("new", "available", 1), agent("sh", "available", 0, { assistant: "shell" }), agent("arc", "available", 0, { archived: true })], 5);
  assert.equal(active, false);
  assert.deepEqual(items.map((item) => item.id), ["new", "old"]);
});

test("names a thread from the first words of the request", () => {
  assert.equal(promptName("  Ajoute un mode   sombre "), "Ajoute un mode sombre");
  assert.equal(promptName("Ajoute un mode sombre à la page tarifs et vérifie le contraste partout", 30), "Ajoute un mode sombre à la…");
});

test("engine quota used is the tightest window across accounts", () => {
  const rows = [{ provider: "claude", windows: [{ remainingPercent: 80 }, { remainingPercent: 40 }] }, { provider: "claude", windows: [{ remainingPercent: 90 }] }, { provider: "codex", windows: [{}] }];
  assert.equal(engineUsed(rows, "claude"), 60);
  assert.equal(engineUsed(rows, "codex"), null);
});

test("stored choice is kept only while still offered", () => {
  const storage = { getItem: () => "codex" };
  assert.equal(pickStored(storage, "k", ["claude", "codex"], "claude"), "codex");
  assert.equal(pickStored(storage, "k", ["claude"], "claude"), "claude");
  assert.equal(pickStored({ getItem: () => { throw new Error("denied"); } }, "k", ["claude"], "claude"), "claude");
});

test("launch request carries engine, prompt, name and project", () => {
  assert.deepEqual(launchRequest({ prompt: " Corrige le bug ", engine: "codex", projectId: "p1" }), { assistant: "codex", name: "Corrige le bug", prompt: "Corrige le bug", projectId: "p1" });
  assert.equal(launchRequest({ prompt: "x", engine: "claude", projectId: "" }).projectId, null);
});

test("home card line never repeats the creation brief", () => {
  assert.equal(homeLine({ description: "Créé par Noyau : Tu travailles sur Noyau, corrige l'accueil" }, "available"), "");
  assert.equal(homeLine({ description: "Refonte de l'accueil" }, "available"), "Refonte de l'accueil");
  assert.equal(homeLine({ description: "Créé par Noyau : x", agentStatus: { tool: "Edit" } }, "working"), "Edit");
  assert.equal(homeLine({}, "available"), "");
});
