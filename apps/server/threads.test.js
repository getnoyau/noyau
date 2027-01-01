// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { ThreadService } from "./threads.js";

function harness({ states = ["working", "available"], transcript = [[], [{ role: "assistant", text: "Fait." }]], yolo = false } = {}) {
  const store = new Map([["noyau-1", { yolo, model: "opus" }]]);
  const agent = { id: "a1", sessionId: "noyau-1", name: "Worker", assistant: "claude", projectId: "p1", projectName: "Noyau", cwd: "/w", status: "available", activityAt: "2026-11-26T10:00:00Z" };
  const sent = [];
  const created = [];
  let stateIndex = 0;
  let transcriptIndex = 0;
  let clock = 0;
  const agents = {
    list: async () => [agent],
    resolve: async (id) => { if (!["a1", "Worker", "noyau-1"].includes(id)) throw new Error("introuvable"); return agent; },
    resolveForMessage: (id) => agents.resolve(id),
    context: async () => ({ agent, messages: transcript[Math.min(transcriptIndex, transcript.length - 1)] }),
    create: async (options) => { created.push(options); return { agent: { ...agent, id: "a2", sessionId: "noyau-2", yolo: options.yolo !== false, model: null } }; },
    stop: async () => ({ success: true, stopped: "a1", name: "Worker" }),
  };
  const tmux = {
    list: async () => (states[Math.min(stateIndex, states.length - 1)] === "gone" ? [] : [{ id: "noyau-1" }]),
    captureVisible: async () => "",
    submit: async (id, text, options) => { sent.push({ id, text, ...options }); },
  };
  const agentStatus = { status: () => { const state = states[Math.min(stateIndex, states.length - 1)]; return { state, label: state }; } };
  const service = new ThreadService({
    agents, tmux, agentStatus, store: { get: (id) => store.get(id) },
    now: () => clock, pollMs: 1000, startGraceMs: 10_000,
    sleep: async (ms) => { clock += ms; stateIndex += 1; transcriptIndex += 1; },
  });
  return { service, sent, created, store };
}

test("send refuses a thread shared read-only with the caller", async () => {
  const { service, sent } = harness();
  service.agents.access = { sessionWritable: (profileId) => profileId === "alex" };
  await assert.rejects(service.send("kim", "a1", { message: "bonjour", full: true }), (error) => error.statusCode === 403);
  assert.equal(sent.length, 0);
  await service.send("alex", "a1", { message: "bonjour", full: true });
  assert.equal(sent.length, 1);
});

test("start refuses a project the profile cannot see", async () => {
  const { service, created } = harness();
  service.resolveProject = (profileId, raw) => (profileId === "alex" && raw === "Noyau" ? "p1" : null);
  await assert.rejects(service.start("alex", { prompt: "x", project: "Coffre de Sam" }), (error) => error.statusCode === 404);
  await service.start("alex", { prompt: "x", project: "Noyau" });
  assert.deepEqual([created.length, created[0].projectId], [1, "p1"]);
});
