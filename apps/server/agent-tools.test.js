// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { AgentCommunicationService } from "./agent-tools.js";

test("an agent never creates a child with more permissions than itself", async () => {
  const created = [];
  const tmux = { async create(options) { created.push(options); return { id: `noyau-claude-${created.length}`, name: options.name, assistant: options.assistant, cwd: options.cwd, yolo: options.yolo, permissionMode: options.permissionMode }; } };
  const sessions = {
    calm: { profileId: "sam", assistant: "claude", cwd: process.cwd(), yolo: false, permissionMode: "supervised", restrictions: { engines: ["claude"] } },
    edits: { profileId: "sam", assistant: "claude", cwd: process.cwd(), yolo: false, permissionMode: "accept-edits" },
    free: { profileId: "sam", assistant: "claude", cwd: process.cwd(), yolo: true, permissionMode: "full" },
  };
  const service = new AgentCommunicationService({ tmux, store: { get: (id) => sessions[id] || null, all: () => sessions } });
  const make = (callerSessionId, extra) => service.create({ name: "Child", assistant: "claude", cwd: process.cwd(), callerSessionId, profileId: "sam", ...extra });
  await make("calm", { yolo: true });
  assert.equal(created.at(-1).yolo, false);
  assert.equal(created.at(-1).permissionMode, "supervised");
  assert.deepEqual(created.at(-1).restrictions, { engines: ["claude"] }, "restrictions follow the child");
  await make("calm", { permissionMode: "full" });
  assert.equal(created.at(-1).permissionMode, "supervised");
  await make("edits", { permissionMode: "auto" });
  assert.equal(created.at(-1).permissionMode, "accept-edits");
  await make("edits", { permissionMode: "supervised" });
  assert.equal(created.at(-1).permissionMode, "supervised", "a narrower mode stays allowed");
  await make("free", { permissionMode: "full" });
  assert.equal(created.at(-1).permissionMode, "full");
  assert.equal(created.at(-1).yolo, true);
});

test("AgentCommunicationService resolve finds by exact name or id, never by project or substring", async () => {
  const tmux = {
    async list() {
      return [
        { id: "noyau-codex-1", managed: true, assistant: "codex", cwd: "/projects/orbit-faker", activityAt: "2026-09-02T10:00:00Z" },
        { id: "noyau-claude-2", managed: true, assistant: "claude", cwd: "/projects/orbit-scraper", activityAt: "2026-09-02T11:00:00Z" },
        { id: "noyau-antigravity-3", managed: true, assistant: "antigravity", cwd: "/projects/atlas.dev", activityAt: "2026-09-02T12:00:00Z" },
      ];
    },
    async captureVisible() { return ""; }
  };
  const store = {
    get(id) {
      if (id === "noyau-codex-1") return { name: "Orbit Faker", projectId: "p1" };
      if (id === "noyau-claude-2") return { name: "Orbit Scraper", projectId: "p1" };
      if (id === "noyau-antigravity-3") return { name: "Atlas App", projectId: "p2" };
      return null;
    }
  };
  const projects = {
    get(id) {
      if (id === "p1") return { name: "Orbit" };
      if (id === "p2") return { name: "Atlas" };
      return null;
    }
  };

  const service = new AgentCommunicationService({ tmux, store, projects });

  const exactName = await service.resolve("Orbit Faker");
  assert.equal(exactName.id, "noyau-codex-1");

  await assert.rejects(() => service.resolve("scraper"), (error) => error.statusCode === 404 && /partial name.*"Orbit Scraper" \(project Orbit, ID noyau-claude-2\)/.test(error.message));
  await assert.rejects(() => service.resolve("atlas"), /"Atlas App" \(project Atlas, ID noyau-antigravity-3\)/);

  const byId = await service.resolve("noyau-codex-1");
  assert.equal(byId.name, "Orbit Faker");

  await assert.rejects(() => service.resolve("agent-inconnu"), /Agent not found for "agent-inconnu"/);
});

test("a profile can read and drive a shared agent but not another profile's private agent", async () => {
  const submitted = [];
  const killed = [];
  const sessions = { "agent-private": { profileId: "owner" }, "agent-shared": { profileId: "owner" }, "agent-readonly": { profileId: "owner" } };
  const tmux = {
    async list() { return [
      { id: "agent-private", managed: true, profileId: "owner", assistant: "codex", activityAt: "2026-09-02T10:00:00Z" },
      { id: "agent-shared", managed: true, profileId: "owner", assistant: "claude", activityAt: "2026-09-02T11:00:00Z" },
      { id: "agent-readonly", managed: true, profileId: "owner", assistant: "claude", activityAt: "2026-09-02T09:00:00Z" },
    ]; },
    async captureVisible() { return "contenu"; },
    async submit(id) { submitted.push(id); },
    async kill(id) { killed.push(id); },
  };
  const store = { get: (id) => sessions[id] || null, all: () => sessions };
  // Server rules: shared for writing, shared for reading, private.
  const access = {
    sessionVisible: (profileId, id) => sessions[id]?.profileId === profileId || id !== "agent-private",
    sessionWritable: (profileId, id) => sessions[id]?.profileId === profileId || id === "agent-shared",
    projectVisible: () => false,
    projectWritable: () => false,
  };
  const service = new AgentCommunicationService({ tmux, store, access });
  await assert.rejects(() => service.context("agent-private", { profileId: "visitor" }), /Agent not found/);
  await assert.rejects(() => service.send("agent-private", { profileId: "visitor", message: "reprends" }), /Agent not found/);
  await assert.rejects(() => service.send("agent-readonly", { profileId: "visitor", message: "reprends" }), /read-only/);
  await assert.rejects(() => service.stop("agent-shared", { profileId: "visitor" }), /only its owner/);
  await assert.rejects(() => service.assignProject("agent-shared", "Atlas", { profileId: "visitor" }), /only its owner/);
  const restarted = [];
  const restart = (id, options) => service.restart(id, { relaunch: async (agent) => { restarted.push(agent); return { resumed: true }; }, blocker: async () => null, ...options });
  await assert.rejects(() => restart("agent-shared", { profileId: "visitor" }), /only its owner/);
  const owner = sessions["agent-shared"].profileId;
  await assert.rejects(() => restart("agent-shared", { profileId: owner, callerSessionId: "agent-shared" }), /cannot restart itself/);
  await assert.rejects(() => restart("agent-shared", { profileId: owner, blocker: async () => "The agent is working." }), { statusCode: 409 });
  assert.deepEqual(restarted, []);
  assert.equal((await restart("agent-shared", { profileId: owner })).resumed, true);
  assert.deepEqual(restarted, ["agent-shared"]);
  assert.deepEqual(submitted, []);
  assert.deepEqual(killed, []);

  const list = await service.list({ profileId: "visitor" });
  assert.deepEqual(list.map((agent) => agent.id).sort(), ["agent-readonly", "agent-shared"]);
  const ctx = await service.context("agent-shared", { profileId: "visitor" });
  assert.equal(ctx.agent.id, "agent-shared");
});

// Three projects; "Social" exists in the first two, "Solo" only in Octave, and Atlas has two agents named "Twin".
function namesakes() {
  const entries = {
    "noyau-agent-a1": { name: "Coordinator", projectId: "atlas" },
    "noyau-agent-a2": { name: "Social", projectId: "atlas" },
    "noyau-agent-a3": { name: "Twin", projectId: "atlas" },
    "noyau-agent-a4": { name: "Twin", projectId: "atlas" },
    "noyau-agent-o1": { name: "Social", projectId: "octave" },
    "noyau-agent-o2": { name: "Solo", projectId: "octave" },
    "noyau-agent-o3": { name: "Social-image", projectId: "octave" },
    "noyau-agent-n1": { name: "Free", projectId: null },
  };
  const all = { atlas: { name: "Atlas" }, octave: { name: "Octave" } };
  const sent = [];
  const tmux = {
    // Octave agents are the most recent: the old lookup took the first of the list.
    async list() { return Object.keys(entries).map((id) => ({ id, managed: true, assistant: "claude", cwd: `/projects/${entries[id].projectId}`, activityAt: `2026-12-22T1${entries[id].projectId === "octave" ? 9 : 0}:00:00Z` })); },
    async captureVisible() { return ""; },
    async submit(id, text) { sent.push({ id, text }); },
  };
  const store = { get: (id) => entries[id], all: () => entries, async set(id, value) { entries[id] = value; } };
  const service = new AgentCommunicationService({ tmux, store, projects: { get: (id) => all[id] || null, all: () => all } });
  const send = (target, options = {}) => service.send(target, { message: "Redo the banner", callerSessionId: "noyau-agent-a1", ...options });
  return { service, entries, sent, send };
}

test("a name found only in another project is refused until the project or the ID is given", async () => {
  const { sent, send } = namesakes();
  await assert.rejects(() => send("Solo"), (error) => error.statusCode === 409 && /only in another one: "Solo" \(project Octave, ID noyau-agent-o2\)/.test(error.message));
  await assert.rejects(() => send("Social", { callerSessionId: "noyau-agent-n1" }), /project Atlas, ID noyau-agent-a2.*|project Octave, ID noyau-agent-o1/, "an agent without a project owns no project's names");
  await assert.rejects(() => send("Coordinator", { project: "Octave" }), /No agent named "Coordinator" in project "Octave"/);
  assert.deepEqual(sent, []);
  await send("Solo", { project: "octave" });
  await send("Social", { project: "octave" });
  await send("noyau-agent-o2");
  assert.deepEqual(sent.map(({ id }) => id), ["noyau-agent-o2", "noyau-agent-o1", "noyau-agent-o2"]);
});

test("with the inbox on, a message between agents is kept and never typed; a person's and the setting off keep typing", async () => {
  const sessions = { "noyau-agent-a1": { name: "Writer" }, "noyau-agent-b1": { name: "Reader", assistant: "claude" } };
  const listed = Object.keys(sessions).map((id) => ({ id, managed: true, assistant: "claude", cwd: "/projects/x", activityAt: "2026-12-22T10:00:00Z" }));
  const typed = [], boxed = [];
  const tmux = { list: async () => listed, captureVisible: async () => "", submit: async (id, text) => { typed.push(text); return { confirmed: true }; } };
  const service = new AgentCommunicationService({ tmux, store: { get: (id) => sessions[id] || null, all: () => sessions } });
  let isOn = false;
  service.inbox = { isEnabled: () => isOn, post: async (id, text, sender, options) => boxed.push({ id, text, ...options }) };
  const send = (message, options) => service.send("noyau-agent-b1", { message, callerSessionId: "noyau-agent-a1", ...options });
  await send("off");
  isOn = true;
  const result = await send("STOP now");
  await send("from the person", { byPerson: true });
  assert.deepEqual([result.held, result.boxed, typed.length], [true, true, 2]);
  assert.deepEqual(boxed, [{ id: "noyau-agent-b1", text: "[Message inter-agent de « Writer »]:\nSTOP now", isStop: true }]);
  // Codex cuts a long command output in the middle: what it would not print whole is typed.
  listed[1].assistant = "codex";
  await send("é".repeat(5000));
  assert.deepEqual([typed.length, boxed.length], [3, 1]);
});
