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

test("AgentCommunicationService transmet le modèle Claude demandé", async () => {
  let created;
  const tmux = { async create(options) { created = options; return { id: "noyau-claude-test", name: options.name, assistant: options.assistant, projectId: null, cwd: options.cwd, yolo: false, agentState: "working" }; } };
  const service = new AgentCommunicationService({ tmux });
  await service.create({ name: "Orbit Marketing", assistant: "claude", model: "claude-opus-5-5", cwd: process.cwd(), prompt: "brief", yolo: false });
  assert.equal(created.model, "claude-opus-5-5");
});

test("AgentCommunicationService list enrichit et filtre les agents actifs", async () => {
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

test("AgentCommunicationService resolve trouve par nom, id, projet et substring", async () => {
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

  await assert.rejects(() => service.resolve("agent-inconnu"), /Agent introuvable pour « agent-inconnu »/);
});

test("AgentCommunicationService send injecte message formaté dans la session cible", async () => {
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

test("un profil peut lire et piloter un agent partagé mais pas un agent privé d'un autre profil", async () => {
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
  // Règles du serveur : partagé en écriture, partagé en lecture, privé.
  const access = {
    sessionVisible: (profileId, id) => sessions[id]?.profileId === profileId || id !== "agent-private",
    sessionWritable: (profileId, id) => sessions[id]?.profileId === profileId || id === "agent-shared",
    projectVisible: () => false,
    projectWritable: () => false,
  };
  const service = new AgentCommunicationService({ tmux, store, access });
  await assert.rejects(() => service.context("agent-private", { profileId: "visitor" }), /Agent introuvable/);
  await assert.rejects(() => service.send("agent-private", { profileId: "visitor", message: "reprends" }), /Agent introuvable/);
  await assert.rejects(() => service.send("agent-readonly", { profileId: "visitor", message: "reprends" }), /lecture seule/);
  await assert.rejects(() => service.stop("agent-shared", { profileId: "visitor" }), /seul son propriétaire/);
  await assert.rejects(() => service.assignProject("agent-shared", "Atlas", { profileId: "visitor" }), /seul son propriétaire/);
  assert.deepEqual(submitted, []);
  assert.deepEqual(killed, []);

  const list = await service.list({ profileId: "visitor" });
  assert.deepEqual(list.map((agent) => agent.id).sort(), ["agent-readonly", "agent-shared"]);
  const ctx = await service.context("agent-shared", { profileId: "visitor" });
  assert.equal(ctx.agent.id, "agent-shared");
});

test("AgentCommunicationService context inclut les fichiers de projet partagés", async () => {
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

test("un envoi bloqué dans la file de l'agent ne fige pas l'appelant", async () => {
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
  assert.equal(first.cwd, path.join(root, ".noyau-worktrees", "repo-equipe-ui", "app"));
  const second = await createAgentWorktree(repo, "Équipe UI");
  assert.equal(second.branch, "agent/equipe-ui-2");
  await assert.rejects(createAgentWorktree(root, "x"), /pas un dépôt git/);
});

test("équipe: chaque agent connaît sujet, rôle et coéquipiers", async () => {
  const service = new AgentCommunicationService({ tmux: {} });
  const calls = [];
  service.create = async (options) => { calls.push(options); return { agent: { id: `id-${calls.length}`, name: options.name, assistant: "claude" } }; };
  const result = await service.createTeam({ topic: "Refonte", assistant: "claude", members: [{ name: "Front", task: "UI" }, { name: "Back", task: "API", assistant: "codex" }], worktree: true, projectId: "p1" });
  assert.equal(calls[0].assistant, "claude");
  assert.equal(calls[1].assistant, "codex");
  assert.deepEqual(result.agents.map((agent) => agent.name), ["Front", "Back"]);
  assert.match(calls[0].prompt, /Sujet commun de l'équipe : Refonte/);
  assert.match(calls[0].prompt, /« Back » \(API\)/);
  assert.equal(calls[1].worktree, true);
  await assert.rejects(() => service.createTeam({ topic: "X", members: [{ name: "A" }] }), /2 à 8/);
  await assert.rejects(() => service.createTeam({ topic: "X", members: [{ name: "A" }, { name: "a" }] }), /même nom/);
});

test("équipe avec plafond: enregistrée après le lancement, plafond invalide refusé avant", async () => {
  const { TeamBudgetService } = await import("./team-budget.js");
  const service = new AgentCommunicationService({ tmux: {} });
  const calls = [];
  service.create = async (options) => { calls.push(options); return { agent: { id: `id-${calls.length}`, name: options.name, projectId: "p1" } }; };
  const created = [];
  service.teams = { constructor: TeamBudgetService, create: async (team) => { created.push(team); return { id: "team-1", capPercent: team.capPercent }; } };
  const result = await service.createTeam({ topic: "X", members: [{ name: "A" }, { name: "B" }], capPercent: "5" });
  assert.deepEqual(result.team, { id: "team-1", capPercent: 5 });
  assert.equal(created[0].projectId, "p1");
  await assert.rejects(() => service.createTeam({ topic: "X", members: [{ name: "C" }, { name: "D" }], capPercent: 0 }), /Plafond invalide/);
  assert.equal(calls.length, 2, "rien lancé avec un plafond invalide");
});

test("rename garde l'id stable et refuse un nom déjà porté", async () => {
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
  await assert.rejects(() => service.rename("Paiements & abonnements", "atlas", { profileId: "p" }), /déjà porté/);
  await assert.rejects(() => service.rename("Atlas", "  ", { profileId: "p" }), /Nom requis/);
});
