// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { TmuxController } from "./tmux.js";
import { SessionStore } from "./session-store.js";
import { HandoverService } from "./handover.js";
import { UsageService } from "./usage.js";

const run = promisify(execFile);

test("transcript discovery stays inside the selected Claude account", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-claude-roots-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const cwd = "/example/project", folder = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  const first = path.join(dir, "one"), second = path.join(dir, "two");
  await fs.mkdir(path.join(first, folder), { recursive: true });
  await fs.mkdir(path.join(second, folder), { recursive: true });
  const file = path.join(second, folder, "session-1.jsonl");
  await fs.writeFile(file, "{}\n");
  const rootFor = (id) => { if (id !== "second") throw new Error("unknown account"); return second; };
  const handover = new HandoverService({ claudeRoot: first, claudeRootForAccount: rootFor });
  const usage = new UsageService({ claudeRoot: first, claudeRootForAccount: rootFor });
  assert.equal(await handover.claudeFile({ cwd, agentSessionId: "session-1", claudeAccountId: "second", strict: true }), file);
  assert.equal(await handover.claudeFile({ cwd, agentSessionId: "session-1", strict: true }), null);
  assert.equal(await handover.claudeFile({ cwd, claudeAccountId: "second" }), null);
  assert.equal(await usage.discoverClaudeTranscript(cwd, "session-1", "second"), file);
  assert.equal(await usage.discoverClaudeTranscript(cwd, null, "second"), null);
  assert.equal(await usage.discoverClaudeTranscript(cwd, "not-this-agent", "second"), null);
  assert.equal(await usage.discoverClaudeTranscript(cwd, "session-1"), null);
});

test("real tmux uses account configuration only in the target Claude process", async (t) => {
  try { await run("tmux", ["-V"]); } catch { t.skip("tmux unavailable"); return; }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-claude-env-"));
  const socket = path.join(dir, "tmux.sock"), provider = path.join(dir, "provider.sh"), output = path.join(dir, "seen");
  t.after(async () => { await run("tmux", ["-S", socket, "kill-server"]).catch(() => {}); await fs.rm(dir, { recursive: true, force: true }); });
  await fs.writeFile(provider, '#!/bin/sh\nprintf "%s\\n" "$@" > "$PWD/args"\nprintf "%s" "${CLAUDE_CONFIG_DIR:-}" > "$PWD/seen"\nexec sleep 30\n', { mode: 0o700 });
  const store = new SessionStore(path.join(dir, "sessions.json"));
  const controller = new TmuxController({ store, workspaceRoot: dir, claudeBinary: provider, agentSettingsRoot: path.join(dir, "agent-settings"), claudeConfigForAccount: (id) => { assert.equal(id, "second"); return path.join(dir, "second"); } });
  controller.run = (args) => run("tmux", ["-S", socket, ...args]);
  controller.acceptTrustPrompt = async () => {};
  async function value() { for (let i = 0; i < 50; i++) { try { return await fs.readFile(output, "utf8"); } catch { await new Promise((r) => setTimeout(r, 20)); } } throw new Error("provider did not start"); }
  const expectedSessionId = "a31730f6-5d2e-40a9-a31f-9fa8e09591fe";
  const session = await controller.create({ assistant: "claude", cwd: dir, claudeAccountId: "second", newClaudeSessionId: expectedSessionId, prompt: "context ".repeat(3000) });
  assert.equal(await value(), path.join(dir, "second"));
  assert.equal(session.agentSessionId, expectedSessionId);
  const launchArgs = await fs.readFile(path.join(dir, "args"), "utf8");
  assert.ok(launchArgs.includes(`--session-id\n${expectedSessionId}\n`));
  assert.ok(launchArgs.includes("context context"));
  const runtime = JSON.parse(await fs.readFile(path.join(dir, "agent-settings", `${session.id}.account-runtime.json`), "utf8"));
  assert.ok(runtime.hooks.Stop[0].hooks[0].command.includes("notify-hook.js"));
  assert.ok(runtime.hooks.UserPromptSubmit[0].hooks[0].command.includes("todo-track-hook.js"));
  const envArgs = controller.accountEnvironment("claude", "second");
  assert.ok(envArgs.includes("ANTHROPIC_API_KEY"));
  assert.ok(envArgs.includes("-u"));
  await assert.rejects(controller.create({ assistant: "claude", cwd: dir, replaceId: session.id, preSpawn: async () => "Un message arrive." }), /Un message arrive/);
  assert.equal(await controller.exists(session.id), true);
  assert.equal(store.get(session.id).claudeAccountId, "second");
  await fs.unlink(output);
  await controller.restartAgent({ id: session.id, assistant: "claude", cwd: dir });
  assert.equal(await value(), path.join(dir, "second"));
  await run("tmux", ["-S", socket, "kill-session", "-t", session.id]);
  await fs.unlink(output);
  await controller.restoreOne(session.id);
  assert.equal(await value(), path.join(dir, "second"));
  await fs.unlink(output);
  const secondSessionId = "b31730f6-5d2e-40a9-a31f-9fa8e09591fe";
  const back = await controller.create({ assistant: "claude", cwd: dir, replaceId: session.id, claudeAccountId: null, newClaudeSessionId: secondSessionId, prompt: "Contexte transféré : marqueur de test" });
  assert.equal(await value(), process.env.CLAUDE_CONFIG_DIR || "");
  assert.equal(back.id, session.id);
  assert.equal(back.agentId, session.agentId);
  assert.equal(back.agentSessionId, secondSessionId);
  assert.equal(back.accountSessionGuard, true);
  assert.ok((await fs.readFile(path.join(dir, "args"), "utf8")).includes("Contexte transféré : marqueur de test"));
});

test("isolated account rejects agent settings that override subscription authentication", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-agent-config-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const id = "noyau-agent-test";
  const settings = path.join(dir, `${id}.json`);
  await fs.writeFile(settings, JSON.stringify({ env: { ANTHROPIC_API_KEY: "test-only" } }));
  const controller = new TmuxController({ workspaceRoot: dir, store: {}, agentSettingsRoot: dir });
  await assert.rejects(controller.agentSettingsArgs(id, "second"), /requires another provider/);
  await fs.writeFile(settings, JSON.stringify({ disableAllHooks: true }));
  await assert.rejects(controller.agentSettingsArgs(id, "second"), /Agent hooks are unavailable/);
});

test("a session resumed from another folder keeps its bound transcript", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-claude-bound-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const other = path.join(root, "-tmp-runs");
  await fs.mkdir(other, { recursive: true });
  const file = path.join(other, "abc-1.jsonl");
  await fs.writeFile(file, "{}\n");
  const handover = new HandoverService({ claudeRoot: root });
  assert.equal(await handover.claudeFile({ cwd: "/example/project", agentSessionId: "abc-1", transcriptPath: file, strict: true }), file);
  assert.equal(await handover.claudeFile({ cwd: "/example/project", agentSessionId: "other", transcriptPath: file, strict: true }), null);
  assert.equal(await handover.claudeFile({ cwd: "/example/project", agentSessionId: "abc-1", transcriptPath: "/etc/abc-1.jsonl", strict: true }), null);
});
