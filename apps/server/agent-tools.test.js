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

test("AgentCommunicationService passes on the requested Claude model", async () => {
  let created;
  const tmux = { async create(options) { created = options; return { id: "noyau-claude-test", name: options.name, assistant: options.assistant, projectId: null, cwd: options.cwd, yolo: false, agentState: "working" }; } };
  const service = new AgentCommunicationService({ tmux });
  await service.create({ name: "Orbit Marketing", assistant: "claude", model: "claude-opus-5-5", cwd: process.cwd(), prompt: "brief", yolo: false });
  assert.equal(created.model, "claude-opus-5-5");
});

test("an agent cannot create an agent on a model the engine does not have", async () => {
  const created = [];
  const tmux = { async create(options) { created.push(options); return { id: `noyau-codex-${created.length}`, name: options.name, assistant: options.assistant, cwd: options.cwd, yolo: false }; } };
  const models = [{ id: "gpt-6.3-astra", label: "GPT-6.3-Astra", efforts: ["low", "high"] }, { id: "gpt-6-luna", label: "GPT-6-Luna", efforts: ["low"] }];
  const service = new AgentCommunicationService({ tmux, modelCatalog: async () => ({ models }) });
  await assert.rejects(
    service.create({ name: "Guess", assistant: "codex", engineStrict: true, model: "gpt-5-turbo", cwd: process.cwd() }),
    (error) => error.statusCode === 400 && /Unknown codex model "gpt-5-turbo"\. Available: gpt-6\.3-astra, gpt-6-luna\. List them with: node scripts\/noyau-agent\.mjs models codex/.test(error.message),
  );
  assert.equal(created.length, 0);
  await service.create({ name: "Label", assistant: "codex", engineStrict: true, model: "GPT-6.3-Astra", cwd: process.cwd() });
  assert.equal(created.at(-1).model, "gpt-6.3-astra", "a model's label resolves to its id");
});

test("AgentCommunicationService list enriches and filters active agents", async () => {
  const tmux = {
    async list() {
      return [
        { id: "noyau-codex-1", managed: true, assistant: "codex", cwd: "/projects/orbit-faker", activityAt: "2026-09-02T10:00:00Z" },
        { id: "noyau-claude-2", managed: true, assistant: "claude", cwd: "/projects/orbit-scraper", activityAt: "2026-09-02T11:00:00Z" },
        { id: "external-tmux", managed: false, assistant: "shell", cwd: "/home", activityAt: "2026-09-02T09:00:00Z" },
      ];
    },
    async captureVisible() { return "prompt>"; }
  };
  const store = {
    get(id) {
      if (id === "noyau-codex-1") return { name: "Orbit Faker", projectId: "p1" };
      if (id === "noyau-claude-2") return { name: "Orbit Scraper", projectId: "p1", favorite: true };
      return null;
    }
  };
  const projects = {
    get(id) {
      if (id === "p1") return { name: "Orbit" };
      return null;
    }
  };
  const agentStatus = {
    status(id) {
      return { state: "available", label: "Disponible" };
    }
  };

  const service = new AgentCommunicationService({ tmux, store, projects, agentStatus });
  const list = await service.list();

  assert.equal(list.length, 2);
  assert.equal(list[0].name, "Orbit Scraper");
  assert.equal(list[0].projectName, "Orbit");
  assert.equal(list[0].favorite, true);
  assert.equal(list[1].name, "Orbit Faker");
});

test("AgentCommunicationService resolve finds by name, id, project and substring", async () => {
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

  const partialName = await service.resolve("scraper");
  assert.equal(partialName.id, "noyau-claude-2");

  const byProject = await service.resolve("atlas");
  assert.equal(byProject.id, "noyau-antigravity-3");

  const byId = await service.resolve("noyau-codex-1");
  assert.equal(byId.name, "Orbit Faker");

  await assert.rejects(() => service.resolve("agent-inconnu"), /Agent not found for "agent-inconnu"/);
});

test("AgentCommunicationService send injects a formatted message into the target session", async () => {
  let submitted = null;
  const tmux = {
    async list() {
      return [
        { id: "noyau-codex-1", managed: true, assistant: "codex", cwd: "/projects/orbit-faker", activityAt: "2026-09-02T10:00:00Z" },
        { id: "noyau-claude-2", managed: true, assistant: "claude", cwd: "/projects/orbit-scraper", activityAt: "2026-09-02T11:00:00Z" },
      ];
    },
    async captureVisible() { return ""; },
    async submit(id, text) {
      submitted = { id, text };
    }
  };
  const store = {
    get(id) {
      if (id === "noyau-codex-1") return { name: "Orbit Faker", projectId: "p1" };
      if (id === "noyau-claude-2") return { name: "Orbit Scraper", projectId: "p1" };
      return null;
    }
  };
  const projects = {
    get(id) {
      if (id === "p1") return { name: "Orbit" };
      return null;
    }
  };

  const service = new AgentCommunicationService({ tmux, store, projects });
  const result = await service.send("Orbit Faker", {
    message: "Voici les détails de l API : POST /api/scrape",
    callerSessionId: "noyau-claude-2"
  });

  assert.equal(result.success, true);
  assert.equal(result.target.name, "Orbit Faker");
  assert.equal(submitted.text.includes("[Message inter-agent de « Orbit Scraper (Projet Orbit) »]:"), true);
  assert.equal(submitted.text.includes("Voici les détails de l API : POST /api/scrape"), true);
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

test("AgentCommunicationService context includes the shared project files", async () => {
  const tmux = {
    async list() {
      return [{ id: "noyau-codex-1", managed: true, assistant: "codex", cwd: "/tmp", activityAt: "2026-09-02T10:00:00Z" }];
    },
    async captureVisible() { return ""; },
  };
  const store = {
    get(id) {
      if (id === "noyau-codex-1") return { name: "Agent Test", projectId: "proj-1" };
      return null;
    },
  };
  const projectFiles = {
    async list(projectId) {
      if (projectId === "proj-1") return [{ name: "doc.pdf", size: 1024 }];
      return [];
    },
  };
  const service = new AgentCommunicationService({ tmux, store, projectFiles });
  const ctx = await service.context("noyau-codex-1");
  assert.equal(ctx.projectFiles.length, 1);
  assert.equal(ctx.projectFiles[0].name, "doc.pdf");
});

test("a send blocked in the agent's queue does not freeze the caller", async () => {
  let release;
  const tmux = {
    async list() { return [{ id: "noyau-codex-1", managed: true, assistant: "codex", cwd: "/projects/orbit-faker", activityAt: "2026-09-02T10:00:00Z" }]; },
    async capture() { return ""; },
    async captureVisible() { return ""; },
    submit() { return new Promise((resolve) => { release = resolve; }); },
  };
  const service = new AgentCommunicationService({ tmux, store: { get: (id) => id === "noyau-codex-1" ? { name: "Orbit Faker", projectId: "p1" } : null }, projects: { get: (id) => id === "p1" ? { name: "Orbit" } : null } });
  service.deliveryWaitMs = 20;
  const result = await service.send("Orbit Faker", { message: "bonjour" });
  assert.equal(result.held, true);
  release();
});

test("agent worktree gets its own branch next to the repository", async () => {
  const { createAgentWorktree } = await import("./agent-tools.js");
  const path = (await import("node:path")).default; const os = await import("node:os"); const fsp = await import("node:fs/promises"); const { execFileSync } = await import("node:child_process");
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "wt-")); const repo = path.join(root, "repo");
  await fsp.mkdir(path.join(repo, "app"), { recursive: true });
  for (const args of [["init", "-q", "-b", "main"], ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"]]) execFileSync("git", args, { cwd: repo });
  const first = await createAgentWorktree(path.join(repo, "app"), "Équipe UI");
  assert.equal(first.branch, "agent/equipe-ui");
  assert.equal(first.cwd, path.join(await fsp.realpath(root), ".noyau-worktrees", "repo-equipe-ui", "app"));
  const second = await createAgentWorktree(repo, "Équipe UI");
  assert.equal(second.branch, "agent/equipe-ui-2");
  await assert.rejects(createAgentWorktree(root, "x"), /not a git repository/);
});

test("team: each agent knows subject, role and teammates", async () => {
  const service = new AgentCommunicationService({ tmux: {} });
  const calls = [];
  service.create = async (options) => { calls.push(options); return { agent: { id: `id-${calls.length}`, name: options.name, assistant: "claude" } }; };
  const result = await service.createTeam({ topic: "Refonte", assistant: "claude", members: [{ name: "Front", task: "UI" }, { name: "Back", task: "API", assistant: "codex" }], worktree: true, projectId: "p1" });
  assert.equal(calls[0].assistant, "claude");
  assert.equal(calls[1].assistant, "codex");
  assert.deepEqual(result.agents.map((agent) => agent.name), ["Front", "Back"]);
  assert.match(calls[0].prompt, /Shared team topic: Refonte/);
  assert.match(calls[0].prompt, /« Back » \(API\)/);
  assert.equal(calls[1].worktree, true);
  await assert.rejects(() => service.createTeam({ topic: "X", members: [{ name: "A" }] }), /2 to 8/);
  await assert.rejects(() => service.createTeam({ topic: "X", members: [{ name: "A" }, { name: "a" }] }), /same name/);
});

test("team with cap: registered after launch, invalid cap rejected before", async () => {
  const { TeamBudgetService } = await import("./team-budget.js");
  const service = new AgentCommunicationService({ tmux: {} });
  const calls = [];
  service.create = async (options) => { calls.push(options); return { agent: { id: `id-${calls.length}`, name: options.name, projectId: "p1" } }; };
  const created = [];
  service.teams = { constructor: TeamBudgetService, create: async (team) => { created.push(team); return { id: "team-1", capPercent: team.capPercent }; } };
  const result = await service.createTeam({ topic: "X", members: [{ name: "A" }, { name: "B" }], capPercent: "5" });
  assert.deepEqual(result.team, { id: "team-1", capPercent: 5 });
  assert.equal(created[0].projectId, "p1");
  await assert.rejects(() => service.createTeam({ topic: "X", members: [{ name: "C" }, { name: "D" }], capPercent: 0 }), /Invalid cap/);
  assert.equal(calls.length, 2, "rien lancé avec un plafond invalide");
});

test("rename keeps the id stable and rejects a name already in use", async () => {
  const entries = {
    "noyau-claude-1": { name: "Telegram relais", profileId: "p", agentId: "noyau-agent-a", agentAliases: ["noyau-old"] },
    "noyau-claude-2": { name: "Atlas", profileId: "p" },
  };
  const store = { get: (id) => entries[id], all: () => entries, async set(id, value) { entries[id] = value; } };
  const tmux = { async list() { return Object.keys(entries).map((id) => ({ id, managed: true, profileId: "p", assistant: "claude", activityAt: "2026-11-11T10:00:00Z" })); }, async captureVisible() { return ""; } };
  const service = new AgentCommunicationService({ tmux, store });
  const result = await service.rename("Telegram relais", "Paiements & abonnements", { profileId: "p" });
  assert.equal(result.name, "Paiements & abonnements");
  assert.equal(result.previousName, "Telegram relais");
  assert.equal(entries["noyau-claude-1"].agentId, "noyau-agent-a");
  assert.deepEqual(entries["noyau-claude-1"].agentAliases, ["noyau-old"]);
  assert.equal((await service.resolve("paiements", { profileId: "p" })).sessionId, "noyau-claude-1");
  await assert.rejects(() => service.rename("Paiements & abonnements", "atlas", { profileId: "p" }), /already used/);
  await assert.rejects(() => service.rename("Atlas", "  ", { profileId: "p" }), /Name required/);
});

test("send refuses self-messaging by name, stable ID or old alias and list flags self", async () => {
  const entries = {
    "noyau-codex-new": { name: "Manager", profileId: "p", agentId: "noyau-agent-mgr", agentAliases: ["noyau-claude-old"] },
    "noyau-claude-2": { name: "Worker", profileId: "p" },
  };
  const store = { get: (id) => entries[id], all: () => entries };
  const sent = [];
  const tmux = {
    async list() { return Object.keys(entries).map((id) => ({ id, managed: true, profileId: "p", assistant: "codex", activityAt: "2026-12-04T10:00:00Z" })); },
    async captureVisible() { return ""; },
    async submit(id, text) { sent.push({ id, text }); },
  };
  const service = new AgentCommunicationService({ tmux, store });
  const list = await service.list({ profileId: "p", withStatus: false, callerSessionId: "noyau-codex-new" });
  assert.equal(list.find((a) => a.name === "Manager").self, true);
  assert.equal(list.find((a) => a.name === "Worker").self, undefined);
  for (const target of ["Manager", "noyau-agent-mgr", "noyau-codex-new", "noyau-claude-old"]) {
    await assert.rejects(() => service.send(target, { message: "hello", callerSessionId: "noyau-codex-new", profileId: "p" }), /Cannot send a message to yourself/);
  }
  assert.equal(sent.length, 0);
  await service.send("Worker", { message: "hello", callerSessionId: "noyau-codex-new", profileId: "p" });
  assert.equal(sent.length, 1);
});
