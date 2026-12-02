// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TeamBudgetService, combineMeasures } from "./team-budget.js";

async function fixture({ percent = 1, working = true } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-teams-"));
  const state = { percent, working, now: Date.parse("2026-11-11T10:00:00Z"), interrupts: [], messages: [], notes: [], measured: [] };
  const sessions = {
    "s-a": { agentId: "agent-a", assistant: "claude", transcriptPath: "/acc/projects/p/a1.jsonl" },
    "s-b": { agentId: "agent-b", assistant: "codex", threadId: "t-b" },
  };
  const service = new TeamBudgetService({
    file: path.join(dir, "teams.json"),
    store: { all: () => sessions },
    measure: async (sources) => { state.measured.push(structuredClone(sources)); return state.percent === null ? { status: "unmeasurable", reason: "low-usage" } : { status: "ok", percent: state.percent }; },
    interrupt: async (id) => state.interrupts.push(id),
    submit: async (id, text) => state.messages.push([id, text]),
    notify: async (team, title) => state.notes.push(title),
    isWorking: async () => state.working,
    now: () => state.now,
    log: {},
  });
  const team = await service.create({ topic: "Refonte", members: [{ id: "agent-a", name: "A" }, { id: "agent-b", name: "B" }], capPercent: 5, profileId: "owner" });
  return { service, state, sessions, team, dir };
}

test("équipe sous le plafond: mesure gardée, rien n'est arrêté", async () => {
  const { service, state, team } = await fixture({ percent: 2 });
  await service.tick();
  assert.equal(service.teams[team.id].state, "active");
  assert.equal(service.teams[team.id].measure.percent, 2);
  assert.deepEqual(state.measured[0], { claude: ["/acc/projects/p/a1.jsonl"], codex: ["t-b"] });
  assert.deepEqual(state.interrupts, []);
});

test("plafond atteint: une alerte, chaque agent arrêté et prévenu une seule fois", async () => {
  const { service, state, team } = await fixture({ percent: 6 });
  await service.tick();
  assert.equal(service.teams[team.id].state, "capped");
  assert.deepEqual(state.interrupts, ["s-a", "s-b"]);
  assert.equal(state.messages.length, 2);
  assert.equal(state.notes.length, 1);
  await service.tick();
  assert.equal(state.interrupts.length, 2, "pas de nouvel arrêt avant 2 min");
  state.now += 3 * 60_000;
  await service.tick();
  assert.equal(state.interrupts.length, 4, "relancé par un message: arrêté de nouveau");
  assert.equal(state.messages.length, 2, "sans nouveau message");
  assert.equal(state.notes.length, 1);
});

test("plafond relevé: l'équipe repart; mesure inconnue: rien n'est arrêté", async () => {
  const { service, state, team } = await fixture({ percent: 6 });
  await service.tick();
  await service.update(team.id, { capPercent: 10 }, "owner");
  assert.equal(service.teams[team.id].state, "active");
  state.percent = null;
  state.now += 10 * 60_000;
  await service.tick();
  assert.equal(service.teams[team.id].measure.status, "unmeasurable");
  assert.equal(state.interrupts.length, 2);
  await assert.rejects(() => service.update(team.id, { capPercent: 500 }, "owner"), /Plafond invalide/);
  await assert.rejects(() => service.update(team.id, { capPercent: 3 }, "other"), /introuvable/);
});

test("conversations successives d'un agent toutes comptées, état gardé sur disque", async () => {
  const { service, sessions, team, dir } = await fixture({ percent: 1 });
  await service.tick();
  sessions["s-a"].transcriptPath = "/acc2/projects/p/a2.jsonl";
  await service.tick();
  const reloaded = new TeamBudgetService({ file: path.join(dir, "teams.json"), store: { all: () => ({}) } });
  await reloaded.load();
  assert.deepEqual(reloaded.teams[team.id].sources.claude, ["/acc/projects/p/a1.jsonl", "/acc2/projects/p/a2.jsonl"]);
  assert.equal(reloaded.list({ profileId: "owner" })[0].sources, undefined);
});

test("mesures par compte: le compte le plus entamé décide", () => {
  assert.deepEqual(combineMeasures([]), { status: "ok", percent: 0, parts: [] });
  const value = combineMeasures([{ status: "ok", provider: "claude", account: "a", percent: 2 }, { status: "ok", provider: "claude", account: "b", percent: 4 }, { status: "unmeasurable", provider: "codex", reason: "low-usage" }]);
  assert.equal(value.percent, 4);
  assert.equal(value.account, "b");
  assert.equal(value.partial, true);
  assert.equal(combineMeasures([{ status: "unmeasurable", reason: "pending" }]).status, "unmeasurable");
});
