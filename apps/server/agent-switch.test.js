// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isolateTmux } from "./test-support/isolated-tmux.js";
import { TmuxController } from "./tmux.js";
import { SessionStore } from "./session-store.js";
import { AgentCommunicationService } from "./agent-tools.js";
import { AgentMemoryService } from "./agent-memory.js";
import { shortTmpDir } from "./test-support/short-tmp.js";

const run = promisify(execFile);

test("real tmux switches providers in place on an isolated socket", async (t) => {
  try { await run("tmux", ["-V"]); } catch { t.skip("tmux unavailable"); return; }
  const directory = await shortTmpDir("noyau-switch-test-");
  const socket = path.join(directory, "tmux.sock");
  // Stand-in providers accept all CLI arguments without running a real AI or using credentials.
  const provider = path.join(directory, "provider.sh");
  await fs.writeFile(provider, '#!/bin/sh\nprintf "%s\\n" "$@" > "$PWD/launch-args"\nprintf "session=%s\\n" "$NOYAU_SESSION_ID"\nexec sleep 60\n', { mode: 0o700 });
  const store = new SessionStore(path.join(directory, "sessions.json"));
  const memory = new AgentMemoryService({ root: path.join(directory, "memory"), claudeRoot: path.join(directory, "claude"), store });
  const controller = new TmuxController({ store, workspaceRoot: directory, codexBinary: provider, claudeBinary: provider, antigravityBinary: provider, memory, codexConfigFile: path.join(directory, "absent-config") });
  isolateTmux(t, controller, socket, directory);
  controller.acceptTrustPrompt = async () => {};
  const service = new AgentCommunicationService({ store, tmux: controller });
  const first = await controller.create({ name: "Test", assistant: "claude", cwd: directory });
  await memory.writeNotes(first.id, { text: "shared-memory-test-marker" });
  for (const assistant of ["codex", "antigravity", "claude"]) {
    // An effort kept for the engine being left must not follow the agent.
    await store.set(first.id, { ...store.get(first.id), engineEffort: { engine: store.get(first.id).assistant, level: "medium" } });
    // Long handoff: beyond the tmux limit, the launch goes through a script.
    const replaced = await controller.create({ name: "Test", replaceId: first.id, assistant, cwd: directory, prompt: `handover 'quote' ${"é".repeat(12_000)} end-marker` });
    assert.equal(replaced.id, first.id);
    assert.equal(store.get(first.id).engineEffort, null);
    assert.equal(replaced.agentId, first.agentId);
    const sessions = await controller.list();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].id, first.id);
    assert.equal(sessions[0].assistant, assistant);
    const [agent] = await service.list();
    assert.equal(agent.id, first.agentId);
    assert.equal(agent.assistant, assistant);
    // Verify the environment belongs to the unchanged runtime after respawn-pane.
    let screen = "";
    // Up to 5 s: a loaded CI runner can take well over the usual few milliseconds to respawn the pane.
    for (let attempt = 0; attempt < 100 && !screen.includes(`session=${first.id}`); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      screen = await controller.captureVisible(first.id);
    }
    assert.ok(screen.includes(`session=${first.id}`));
    let launchArgs = "";
    const flag = assistant === "codex" ? "developer_instructions=" : assistant === "claude" ? "--append-system-prompt" : "--prompt-interactive";
    for (let attempt = 0; attempt < 100; attempt++) {
      launchArgs = await fs.readFile(path.join(directory, "launch-args"), "utf8").catch(() => "");
      if (launchArgs.includes(flag)) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(launchArgs.includes(flag));
    assert.ok(launchArgs.includes("shared-memory-test-marker"));
    assert.ok(launchArgs.includes("handover 'quote'") && launchArgs.includes("end-marker"));
  }
});
