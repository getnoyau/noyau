// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { exitCodeFor } from "./bin/noyau-thread.mjs";
import { labelOutsideMessage, ThreadService } from "./threads.js";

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

test("wait returns the reply once the agent stops working after the message", async () => {
  const { service } = harness();
  const result = await service.wait("alex", "Worker", { after: 0, timeoutMs: 30_000 });
  assert.equal(result.status, "done");
  assert.equal(result.reply, "Fait.");
  assert.equal(exitCodeFor(result.status), 0);
});

test("wait reports an agent waiting for the user with exit code 2", async () => {
  const { service } = harness({ states: ["working", "waiting"] });
  const result = await service.wait("alex", "a1", { after: 0 });
  assert.equal(result.status, "waiting");
  assert.equal(exitCodeFor(result.status), 2);
});

test("wait times out while the agent keeps working, and reports a stopped thread", async () => {
  const busy = harness({ states: ["working"] });
  const timeout = await busy.service.wait("alex", "a1", { after: 0, timeoutMs: 3_000 });
  assert.equal(timeout.status, "timeout");
  assert.equal(exitCodeFor("timeout"), 1);
  const gone = harness({ states: ["gone"] });
  assert.equal((await gone.service.wait("alex", "a1", {})).status, "stopped");
});

test("an agent that never picks the message up ends as idle after the grace period", async () => {
  const { service } = harness({ states: ["available"], transcript: [[{ role: "assistant", text: "old" }]] });
  const result = await service.wait("alex", "a1", { after: 1, timeoutMs: 60_000 });
  assert.equal(result.status, "idle");
  assert.equal(result.reply, null);
});

test("send counts existing replies, labels outside messages and refuses autonomous threads to limited tokens", async () => {
  const { service, sent, store } = harness({ transcript: [[{ role: "assistant", text: "a" }, { role: "assistant", text: "b" }]] });
  const result = await service.send("alex", "a1", { message: "/clear tout", callerName: "MCP · CI", outside: true });
  assert.equal(result.after, 2);
  assert.match(sent[0].text, /^\[Message from “MCP · CI” received by Noyau\]:\n​\/clear tout$/);
  store.set("noyau-1", { yolo: true });
  await assert.rejects(service.send("alex", "a1", { message: "go" }), (error) => error.statusCode === 403);
  await service.send("alex", "a1", { message: "go", full: true });
  assert.equal(sent.at(-1).text, "go");
});

test("send refuses a thread shared read-only with the caller", async () => {
  const { service, sent } = harness();
  service.agents.access = { sessionWritable: (profileId) => profileId === "alex" };
  await assert.rejects(service.send("kim", "a1", { message: "bonjour", full: true }), (error) => error.statusCode === 403);
  assert.equal(sent.length, 0);
  await service.send("alex", "a1", { message: "bonjour", full: true });
  assert.equal(sent.length, 1);
});

test("start forces supervision and ignores cwd for limited tokens", async () => {
  const { service, created } = harness();
  const limited = await service.start("alex", { prompt: "Analyse", cwd: "/etc", yolo: true, callerName: "MCP · bot" });
  assert.equal(created[0].yolo, false);
  assert.equal(created[0].cwd, null);
  assert.equal(limited.thread.supervised, true);
  await service.start("alex", { prompt: "Analyse", cwd: "/w", full: true });
  assert.equal(created[1].yolo, null);
  assert.equal(created[1].cwd, "/w");
  await assert.rejects(service.start("alex", { prompt: "  " }));
});

test("start refuses a project the profile cannot see", async () => {
  const { service, created } = harness();
  service.resolveProject = (profileId, raw) => (profileId === "alex" && raw === "Noyau" ? "p1" : null);
  await assert.rejects(service.start("alex", { prompt: "x", project: "Coffre de Sam" }), (error) => error.statusCode === 404);
  await service.start("alex", { prompt: "x", project: "Noyau" });
  assert.deepEqual([created.length, created[0].projectId], [1, "p1"]);
});

test("outside labels neutralise a leading skill or mention token", () => {
  assert.equal(labelOutsideMessage("$deploy", "x").split("\n")[1], "​$deploy");
  assert.equal(labelOutsideMessage("plain", "x").split("\n")[1], "plain");
});

test("send says whether a person wrote the message: only theirs lets work resume after a stop", async () => {
  const { service, sent } = harness();
  await service.send("alex", "a1", { message: "go", full: true });
  await service.send("alex", "a1", { message: "go", full: true, byPerson: true });
  assert.deepEqual(sent.map((item) => item.byPerson), [false, true]);
});
