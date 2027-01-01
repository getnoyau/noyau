// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TeamBudgetService } from "./team-budget.js";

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

test("cap reached: one alert, each agent stopped and notified once", async () => {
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
