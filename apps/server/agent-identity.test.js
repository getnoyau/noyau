// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { AgentCommunicationService } from "./agent-tools.js";

const old = "noyau-claude-mvnjtlij-8737";
const previous = "noyau-codex-mvprrm8m-d236";
const current = "noyau-claude-mvpsuv15-ca44";
const stable = "noyau-agent-mvpsuv15-ca44";

function fixture() {
  const entries = { [current]: { name: "Atlas", assistant: "claude", profileId: "owner", projectId: "p1", migratedFrom: previous, agentAliases: [old] } };
  const events = [];
  const store = {
    get: (id) => entries[id] || null,
    all: () => entries,
    set: async (id, value) => { entries[id] = value; },
    setMany: async (updates) => { for (const [id, value] of updates) entries[id] = value; },
  };
  const tmux = {
    list: async () => Object.entries(entries).map(([id, entry]) => ({ ...entry, id, managed: true, activityAt: "2026-10-27T10:00:00Z" })),
    captureVisible: async (id) => { events.push(["read", id]); return "prompt>"; },
    submit: async (id) => { events.push(["send", id]); },
    kill: async (id) => { events.push(["stop", id]); delete entries[id]; },
  };
  const projects = { get: (id) => id === "p1" ? { name: "Atlas", profileId: "owner" } : id === "p2" ? { name: "Noyau" } : null };
  const service = new AgentCommunicationService({ store, tmux, projects });
  service.closeAgent = (id) => tmux.kill(id);
  return { entries, events, store, tmux, service };
}

test("send/read/assign/stop accept stable and historical IDs and target the current runtime", async () => {
  for (const query of [stable, old, previous, current]) {
    const { service, events, entries } = fixture();
    assert.equal((await service.resolve(query)).id, stable);
    assert.equal((await service.send(query, { message: "test", profileId: "owner" })).target.id, stable);
    assert.equal((await service.context(query, { profileId: "owner" })).agent.id, stable);
    await service.assignProject(query, "p2", { profileId: "owner" });
    assert.equal(entries[current].projectId, "p2");
    assert.equal((await service.stop(query, { profileId: "owner" })).stopped, stable);
    assert.deepEqual(events, [["send", current], ["read", current], ["stop", current]]);
  }
});

test("stale IDs cannot fall back to another agent's matching name, project or directory", async () => {
  const { entries, service, events } = fixture();
  const missing = "noyau-claude-missing-dead";
  entries[current].name = missing;
  await assert.rejects(service.send(missing, { message: "never deliver" }), /Agent not found/);
  assert.deepEqual(events, []);
});
