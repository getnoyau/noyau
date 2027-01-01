// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentArchiveService } from "./agent-archive-service.js";
import { TmuxController } from "./tmux.js";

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
