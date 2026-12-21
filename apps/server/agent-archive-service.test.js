// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentArchiveService } from "./agent-archive-service.js";
import { TmuxController } from "./tmux.js";

test("AgentArchiveService archives, lists, filters by profile, and removes entries", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-archive-test-"));
  const archiveFile = path.join(tmpDir, "agent-archives.json");
  const service = new AgentArchiveService({ file: archiveFile });

  await service.archive("noyau-codex-1", {
    name: "Atlas",
    assistant: "codex",
    cwd: "/path/to/atlas",
    projectId: "proj-1",
    profileId: "alex",
    threadId: "thread-abc",
  }, { reason: "closed" });

  await service.archive("noyau-claude-2", {
    name: "Orbit",
    assistant: "claude",
    cwd: "/path/to/orbit",
    projectId: "proj-2",
    profileId: "sam",
    agentSessionId: "session-xyz",
    shared: true,
  }, { reason: "manual" });

  const listAll = await service.list();
  assert.equal(listAll.length, 2);
  assert.equal(listAll[0].id, "noyau-claude-2"); // newest first
  assert.equal(listAll[1].id, "noyau-codex-1");

  const listAlex = await service.list({ profileId: "alex" });
  assert.equal(listAlex.length, 1); // shared archives stay private to the owner profile

  const listSam = await service.list({ profileId: "sam" });
  assert.equal(listSam.length, 1); // includes only sam

  const entry = await service.get("noyau-codex-1");
  assert.equal(entry.name, "Atlas");
  assert.equal(entry.threadId, "thread-abc");
  assert.equal(entry.reason, "closed");

  const removed = await service.remove("noyau-codex-1");
  assert.equal(removed, true);
  const remaining = await service.list();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, "noyau-claude-2");

  await fs.rm(tmpDir, { recursive: true, force: true });
});

test("a profile cannot restore another profile's shared archive", async () => {
  const service = new AgentArchiveService();
  await service.archive("agent-owner", { profileId: "owner", shared: true, assistant: "codex" });
  let created = false;
  await assert.rejects(() => service.restore("agent-owner", {
    profileId: "visitor",
    tmux: { async create() { created = true; } },
  }), /Unauthorized access/);
  assert.equal(created, false);
  assert.equal((await service.list({ profileId: "owner" })).length, 1);
});

test("an archive whose folder or project was withdrawn is not restored", async () => {
  const service = new AgentArchiveService();
  await service.archive("agent-former", { profileId: "sam", assistant: "codex", cwd: "/projects/atlas", projectId: "atlas" });
  let created = false;
  const seen = [];
  await assert.rejects(() => service.restore("agent-former", {
    profileId: "sam",
    tmux: { async create() { created = true; } },
    authorize: (archived) => { seen.push([archived.cwd, archived.projectId]); throw Object.assign(new Error("plus ouvert"), { statusCode: 403 }); },
  }), /plus ouvert/);
  assert.equal(created, false);
  assert.deepEqual(seen, [["/projects/atlas", "atlas"]]);
  assert.equal((await service.list({ profileId: "sam" })).length, 1, "the archive is kept");
});

test("AgentArchiveService restores an archived agent via tmux", async () => {
  const service = new AgentArchiveService();
  await service.archive("noyau-codex-old", {
    agentId: "noyau-agent-stable-beef",
    agentAliases: ["noyau-claude-previous"],
    name: "Atlas",
    assistant: "codex",
    cwd: "/path/to/atlas",
    projectId: "proj-1",
    profileId: "alex",
    threadId: "thread-12345",
    yolo: true,
  });

  let createdArgs = null;
  const mockTmux = {
    create: async (args) => {
      createdArgs = args;
      return { id: "noyau-codex-new", ...args };
    },
  };

  const restored = await service.restore("noyau-codex-old", { tmux: mockTmux, profileId: "alex" });
  assert.equal(restored.name, "Atlas");
  assert.equal(createdArgs.threadId, "thread-12345");
  assert.equal(createdArgs.yolo, true);
  assert.equal(createdArgs.agentId, "noyau-agent-stable-beef");
  assert.deepEqual(createdArgs.agentAliases, ["noyau-claude-previous", "noyau-codex-old"]);

  const remaining = await service.list();
  assert.equal(remaining.length, 0); // removed upon restoration
});

test("restoring brings back account, model, effort and autonomy (paused)", async () => {
  const service = new AgentArchiveService();
  await service.archive("noyau-claude-old", {
    name: "Marketing - auto", assistant: "claude", cwd: "/tmp", profileId: "alex",
    model: "opus", engineEffort: "high", claudeAccountId: "claude-048af7263a08a022ac40b421", autoClaudeSwitch: false,
    autonomy: { enabled: true, paused: false, level: "normal" }, restrictions: null,
  });
  const store = new Map();
  let args = null;
  const tmux = {
    store: { get: (id) => store.get(id), set: async (id, value) => store.set(id, value) },
    create: async (input) => { args = input; store.set("noyau-claude-new", { id: "noyau-claude-new" }); return { id: "noyau-claude-new" }; },
  };
  await service.restore("noyau-claude-old", { tmux, profileId: "alex" });
  assert.equal(args.model, "opus");
  assert.equal(args.claudeAccountId, "claude-048af7263a08a022ac40b421");
  assert.equal(args.autonomy.enabled, true);
  assert.equal(args.autonomy.paused, true);
  assert.equal(store.get("noyau-claude-new").engineEffort, "high");
  assert.equal(store.get("noyau-claude-new").autoClaudeSwitch, false);
});

test("a restored core agent gets its core place back unless another core replaced it", async () => {
  const restoreWith = async (others) => {
    const service = new AgentArchiveService();
    await service.archive("noyau-agent-core", { name: "Noyau", assistant: "claude", cwd: "/tmp", profileId: "alex", core: true });
    const store = new Map(Object.entries(others));
    const tmux = {
      store: { get: (id) => store.get(id), set: async (id, value) => store.set(id, value), all: () => Object.fromEntries(store) },
      create: async () => { store.set("noyau-agent-new", { id: "noyau-agent-new" }); return { id: "noyau-agent-new" }; },
    };
    await service.restore("noyau-agent-core", { tmux, profileId: "alex" });
    return store.get("noyau-agent-new");
  };
  const restored = await restoreWith({});
  assert.equal(restored.core, true);
  assert.equal(restored.autoRestore, true);
  assert.equal((await restoreWith({ "noyau-agent-other": { core: true } })).core, undefined);
});

test("an archive that cannot be written is reported, then kept once the disk is back", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-archive-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  // A plain file where the folder should be: every write fails, whoever runs the test.
  const folder = path.join(dir, "data");
  await fs.writeFile(folder, "");
  const service = new AgentArchiveService({ file: path.join(folder, "agent-archives.json") });
  service.cache = [];
  await assert.rejects(service.archive("noyau-claude-1", { profileId: "alex", assistant: "claude" }));
  assert.deepEqual(await service.list(), [], "not announced as archived");
  await fs.rm(folder);
  await service.archive("noyau-claude-1", { profileId: "alex", assistant: "claude" });
  assert.equal((await new AgentArchiveService({ file: service.file }).list()).length, 1);
});

test("an account that closes many agents only pushes out its own oldest archives", async () => {
  const service = new AgentArchiveService({ maxEntries: 2 });
  await service.archive("noyau-claude-a", { profileId: "alice", assistant: "claude" });
  for (const id of ["1", "2", "3"]) await service.archive(`noyau-claude-b${id}`, { profileId: "bob", assistant: "claude" });
  assert.deepEqual((await service.list({ profileId: "alice" })).map((item) => item.id), ["noyau-claude-a"]);
  assert.deepEqual((await service.list({ profileId: "bob" })).map((item) => item.id).sort(), ["noyau-claude-b2", "noyau-claude-b3"]);
});

async function archiveAndRestore(t, entry) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-archive-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const entries = new Map(), launches = [];
  const store = { get: (id) => entries.get(id) || null, all: () => Object.fromEntries(entries), set: async (id, value) => { entries.set(id, value); } };
  // The real launch code, without tmux: only the command it would run is kept.
  const tmux = new TmuxController({ store, workspaceRoot: dir });
  Object.assign(tmux, { spawn: async (args, options) => { launches.push({ args, ...options }); return { isolation: {} }; }, applyScrollDefaults: async () => {}, acceptTrustPrompt: async () => {}, watchLaunch: () => {}, deliverWhenReady: () => {} });
  const service = new AgentArchiveService({ file: path.join(dir, "agent-archives.json") });
  await service.archive("noyau-old", { name: "Bot", cwd: dir, profileId: "alex", ...entry });
  const session = await new AgentArchiveService({ file: service.file }).restore("noyau-old", { tmux, profileId: "alex" });
  return { restored: entries.get(session.id), launch: launches[0] };
}

test("restoring an agent that runs its own command launches that command again", async (t) => {
  const { restored, launch } = await archiveAndRestore(t, { assistant: "custom", customCommand: { command: "my-bot", args: ["--serve"], label: "Bot" } });
  assert.deepEqual(launch.args.slice(-2), ["my-bot", "--serve"]);
  assert.equal(restored.customCommand.command, "my-bot");
});

test("restoring keeps the isolation, the guardrails, the accounts, the conversation and the pins", async (t) => {
  const pinnedMessages = [{ id: "pin-1", text: "Keep this" }];
  const claude = await archiveAndRestore(t, { assistant: "claude", isolationRequired: true, permissionPreset: "locked", pinnedMessages });
  assert.equal(claude.launch.launch.isolationRequired, true, "asked for at launch");
  assert.equal(claude.restored.isolationRequired, true);
  assert.equal(claude.restored.permissionPreset, "locked");
  assert.deepEqual(claude.restored.pinnedMessages, pinnedMessages);
  const codex = await archiveAndRestore(t, { assistant: "codex", codexAccountId: "codex-second" });
  assert.equal(codex.restored.codexAccountId, "codex-second");
  const antigravity = await archiveAndRestore(t, { assistant: "antigravity", engineAccountId: "agy-second", conversationId: "conv-42" });
  assert.equal(antigravity.restored.engineAccountId, "agy-second");
  assert.equal(antigravity.restored.conversationId, "conv-42");
  assert.equal(antigravity.launch.args[antigravity.launch.args.indexOf("--conversation") + 1], "conv-42");
});
