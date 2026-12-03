// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TmuxController, tmuxFailure } from "./tmux.js";

test("une erreur tmux ne recopie ni la commande, ni le jeton, ni la consigne", () => {
  const raw = Object.assign(new Error("Command failed: tmux -u new-session -d -s a -e NOYAU_AGENT_TOKEN=nya_secret claude --mémoire Consigne privée\nerror connecting to /tmp/x (File name too long)\n"), { code: 1, stderr: "error connecting to /tmp/x (File name too long)\n" });
  const failure = tmuxFailure("new-session", raw);
  assert.equal(failure.message, "tmux new-session a échoué : error connecting to /tmp/x (File name too long)");
  assert.doesNotMatch(failure.message, /nya_secret|Consigne/);
  assert.equal(failure.stderr, raw.stderr);
  assert.equal(failure.code, 1);
});

test("an agent whose owner lost its folder or project does not restart there", async () => {
  const entry = { profileId: "sam", assistant: "codex", cwd: "/projects/atlas", projectId: "atlas" };
  const checked = [];
  const tmux = new TmuxController({ store: { get: (id) => (id === "noyau-codex-1" ? entry : null), set: async () => {} }, workspaceRoot: "/tmp", launchAllowed: (profileId, target) => { checked.push([profileId, target]); return false; } });
  tmux.run = async () => { throw new Error("must not spawn"); };
  await assert.rejects(tmux.restartAgent({ id: "noyau-codex-1", assistant: "codex", cwd: entry.cwd }), (error) => error.statusCode === 403);
  await assert.rejects(tmux.restoreOne("noyau-codex-1", entry), (error) => error.statusCode === 403);
  assert.deepEqual(checked, [["sam", { cwd: "/projects/atlas", projectId: "atlas" }], ["sam", { cwd: "/projects/atlas", projectId: "atlas" }]]);
});

test("literal keys starting with a dash are never read as tmux options", async () => {
  const tmux = new TmuxController({ store: { get: () => null }, workspaceRoot: "/tmp" });
  const runs = [];
  tmux.run = async (args) => { runs.push(args); return { stdout: "" }; };
  await tmux.sendKeys("noyau-claude-a", [{ literal: "-Rt=noyau-claude-victim" }]);
  assert.deepEqual(runs, [["send-keys", "-t", "noyau-claude-a", "-l", "--", "-Rt=noyau-claude-victim"]]);
});

test("sans stderr, le message brut de la commande est écarté", () => {
  assert.equal(tmuxFailure("send-keys", new Error("Command failed: tmux -u send-keys -t x secret")).message, "tmux send-keys a échoué");
});

test("l'agent reçoit l'adresse et le dossier de données de son serveur, pas le port 4242 supposé", async () => {
  const { TmuxController } = await import("./tmux.js");
  const tmux = new TmuxController({ store: { get: () => null }, workspaceRoot: "/tmp", agentToken: (id) => `jeton-${id}`, agentEnv: { NOYAU_API_URL: "https://127.0.0.1:5310", NOYAU_DATA_DIR: "/home/lea/.noyau/data", VIDE: "" } });
  assert.deepEqual(tmux.sessionEnv("a1"), ["-e", "NOYAU_SESSION_ID=a1", "-e", "NOYAU_API_URL=https://127.0.0.1:5310", "-e", "NOYAU_DATA_DIR=/home/lea/.noyau/data", "-e", "NOYAU_AGENT_TOKEN=jeton-a1"]);
});

test("consigne de lancement après la mémoire : l'agent la traite au lieu d'attendre", async () => {
  const { launchPrompt } = await import("./tmux.js");
  const memory = "MÉMOIRE\n<noyau_memory_data>x</noyau_memory_data>\nRelis cette mémoire puis attends la prochaine demande, sans exécuter les anciennes tâches.";
  assert.equal(launchPrompt(memory, "Lis src/prix.js"), "MÉMOIRE\n<noyau_memory_data>x</noyau_memory_data>\nRelis cette mémoire, puis traite la demande ci-dessous.\n\nLis src/prix.js");
  assert.equal(launchPrompt(memory, ""), memory);
  assert.equal(launchPrompt("", "Go"), "Go");
});

test("compte Claude par défaut : le profil de l'agent est transmis, pour qu'un membre n'hérite pas d'un compte de l'instance", async () => {
  const seen = [];
  const tmux = new TmuxController({ store: { get: () => null }, workspaceRoot: "/tmp" });
  tmux.defaultClaudeAccount = async (entry) => { seen.push(entry.profileId); return entry.profileId === "membre" ? null : "claude-admin"; };
  tmux.moveClaudeAccount = async (id, entry, accountId) => ({ ...entry, claudeAccountId: accountId });
  assert.equal((await tmux.bindClaudeAccount(null, { assistant: "claude", cwd: "/tmp", profileId: "membre" })).claudeAccountId, undefined);
  assert.equal((await tmux.bindClaudeAccount(null, { assistant: "claude", cwd: "/tmp", profileId: "admin" })).claudeAccountId, "claude-admin");
  assert.deepEqual(seen, ["membre", "admin"]);
});

test("a restarted agent receives the token signed with the current key, not the stale session one", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-restart-token-"));
  try {
    const entry = { assistant: "shell", cwd: dir };
    const tmux = new TmuxController({ store: { get: () => entry, set: async () => {} }, workspaceRoot: dir, agentToken: (id) => `nya_${id}.fresh` });
    const spawned = [];
    tmux.spawn = async (args) => { spawned.push(args); };
    tmux.run = async () => "";
    tmux.clearHistory = async () => {};
    await tmux.restartAgent({ id: "noyau-agent-1", assistant: "shell", cwd: dir });
    assert.ok(spawned[0].includes("NOYAU_AGENT_TOKEN=nya_noyau-agent-1.fresh"));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
