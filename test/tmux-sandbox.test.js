// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { TmuxController } from "../server/tmux.js";

function service() {
  const data = {};
  const store = { data, get: (id) => data[id] || null, all: () => data, async set(id, value) { data[id] = value; }, async remove(id) { delete data[id]; } };
  const tmux = new TmuxController({ store, workspaceRoot: "/tmp", sandbox: {
    applies: (profileId) => profileId === "membre",
    wrap: async (command, { cwd, profileId, id, env }) => ["bwrap", `--env=${JSON.stringify(env)}`, `--chdir=${cwd}`, `--profil=${profileId}`, `--id=${id}`, "--", ...(command.length ? command : ["/bin/bash", "-l"])],
  } });
  tmux.spawned = [];
  tmux.run = async (args) => { if (["new-session", "respawn-pane"].includes(args[0])) tmux.spawned.push(args); return { stdout: "" }; };
  tmux.acceptTrustPrompt = async () => {};
  tmux.codexThreadResumable = async () => false;
  tmux.list = async () => [];
  tmux.clearHistory = async () => {};
  return tmux;
}

const program = (args) => args.slice(args.indexOf("bwrap") >= 0 ? args.indexOf("bwrap") : args.length);

test("un membre : agent et terminal lancés dans le bac à sable, avec son dossier", async () => {
  const tmux = service();
  await tmux.create({ name: "m", assistant: "shell", cwd: "/tmp", profileId: "membre" });
  const [args] = tmux.spawned;
  assert.equal(program(args)[0], "bwrap");
  assert.ok(program(args).includes("--chdir=/tmp"));
  // The sandbox clears what it inherits: the pane's variables and TERM are handed to it explicitly.
  const env = JSON.parse(program(args)[1].slice("--env=".length));
  assert.equal(env.TERM, "tmux-256color");
  assert.equal(env.NOYAU_SESSION_ID, Object.keys(tmux.store.data)[0]);
  assert.ok(program(args).includes("--profil=membre"));
  assert.deepEqual(args.slice(-2), ["/bin/bash", "-l"]);
  // Redémarrer le terminal relit le propriétaire dans le registre.
  const id = Object.keys(tmux.store.data)[0];
  tmux.spawned = [];
  await tmux.spawn(["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", "/tmp"]);
  assert.ok(program(tmux.spawned[0]).includes(`--id=${id}`));
});

test("un administrateur ou un agent sans compte : pas de bac à sable", async () => {
  for (const profileId of ["admin", null]) {
    const tmux = service();
    await tmux.create({ name: "a", assistant: "shell", cwd: "/tmp", profileId });
    assert.ok(!tmux.spawned[0].includes("bwrap"), String(profileId));
  }
});
