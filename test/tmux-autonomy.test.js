// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TmuxController } from "../apps/server/tmux.js";
import { newAutonomy } from "../apps/server/autonomy.js";

const id = "noyau-autonome1";

async function fixture(t, entry) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tmux-autonomy-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const data = entry ? { [id]: { cwd: directory, ...entry } } : {};
  const store = { get: (key) => data[key] || null, all: () => data, async set(key, value) { data[key] = value; }, async setMany() {}, async remove(key) { delete data[key]; } };
  const controller = new TmuxController({ store, workspaceRoot: directory });
  const commands = [];
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
  controller.acceptTrustPrompt = async () => {};
  controller.launchWindowMs = 0; // the watch of a launch would keep this file open for 15 s
  controller.list = async () => [];
  controller.codexThreadResumable = async () => true;
  return { controller, commands, store, directory };
}
const launch = (commands, verb) => commands.filter((args) => args[0] === verb).at(-1);
const hasPair = (args, first, second) => args.some((value, index) => value === first && args[index + 1] === second);

test("restartAgent: the current level wins and the conversation is resumed", async (t) => {
  const { controller, commands, store } = await fixture(t, { assistant: "claude", autonomy: { ...newAutonomy({ level: "max" }), appliedLevel: "eco" } });
  await controller.restartAgent({ id, assistant: "claude", model: "old", cwd: store.get(id).cwd, threadId: "conv-9" });
  const args = launch(commands, "respawn-pane");
  assert.ok(hasPair(args, "--model", "opus"));
  assert.ok(hasPair(args, "--resume", "conv-9"));
  assert.equal(store.get(id).autonomy.appliedLevel, "max");
});

test("restorePersisted: the level survives a server restart, Claude and Codex", async (t) => {
  const { controller, commands, store, directory } = await fixture(t, { assistant: "claude", autoRestore: true, agentSessionId: "conv-2", autonomy: newAutonomy({ level: "normal" }) });
  await store.set("noyau-autonome2", { assistant: "codex", cwd: directory, autoRestore: true, threadId: "t-2", autonomy: newAutonomy({ level: "eco" }) });
  const result = await controller.restorePersisted();
  assert.equal(result.restored.length, 2);
  const [claude, codex] = commands.filter((args) => args[0] === "new-session");
  assert.ok(hasPair(claude, "--model", "sonnet"));
  assert.ok(hasPair(claude, "--resume", "conv-2"));
  assert.ok(hasPair(codex, "-c", "model_reasoning_effort=low"));
  assert.ok(hasPair(codex, "resume", "t-2"));
});
