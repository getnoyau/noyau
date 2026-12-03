// SPDX-License-Identifier: AGPL-3.0-only
// Vrai serveur isolé : le terminal d'un membre tourne dans bwrap et ne voit ni la clé de la machine ni le tmux de Noyau.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { bwrapAvailable } from "./sandbox.js";
import { hasTmux, startServer } from "./test-support/real-server.js";

const exec = promisify(execFile);

test("le terminal d'un membre est isolé, celui de l'admin non", { skip: (!hasTmux && "tmux absent") || (!bwrapAvailable() && "bwrap indisponible"), timeout: 180_000 }, async (t) => {
  const server = await startServer(t, {
    async prepare({ dir, data }) {
      await fs.writeFile(path.join(dir, "home", ".zshrc"), ""); // sans lui, l'assistant de premier lancement de zsh avale la frappe
      const profiles = JSON.parse(await fs.readFile(path.join(data, "profiles.json"), "utf8"));
      profiles.sam.grants = { agents: true, terminal: true };
      await fs.writeFile(path.join(data, "profiles.json"), JSON.stringify(profiles));
    },
  });
  const tmuxEnv = { PATH: process.env.PATH, TMUX_TMPDIR: path.join(server.dir, "tmux") };
  const tmux = async (...args) => (await exec("tmux", args, { env: tmuxEnv })).stdout;
  const probe = `test -r ${server.data}/access-token && echo CLE-VISIBLE || echo CLE-CACHEE; test -n "$NOYAU_SANDBOX" && echo DANS-BWRAP; tmux ls >/dev/null 2>&1 && echo TMUX-VISIBLE || echo TMUX-CACHE; echo FIN-$((6*7))`;
  async function run(who) {
    const created = await server[who]("POST", "/api/sessions", { json: { name: `Terminal ${who}`, assistant: "shell" } });
    assert.equal(created.status < 300, true, JSON.stringify(created.data));
    const id = created.data.session?.id || created.data.id;
    for (let i = 0; i < 40 && !(await tmux("capture-pane", "-p", "-t", `=${id}:0.0`).catch(() => "")).trim(); i += 1) await new Promise((r) => setTimeout(r, 250));
    await tmux("send-keys", "-t", `=${id}:0.0`, "-l", probe);
    await tmux("send-keys", "-t", `=${id}:0.0`, "Enter");
    let screen = "";
    for (let i = 0; i < 40 && !screen.includes("FIN-42"); i += 1) { await new Promise((r) => setTimeout(r, 250)); screen = await tmux("capture-pane", "-p", "-t", `=${id}:0.0`); }
    return screen;
  }
  const member = await run("sam");
  assert.match(member, /^CLE-CACHEE$/m, member);
  assert.match(member, /^DANS-BWRAP$/m, member);
  assert.match(member, /^TMUX-CACHE$/m, member);
  const admin = await run("alex");
  assert.match(admin, /^CLE-VISIBLE$/m, admin);
  assert.doesNotMatch(admin, /^DANS-BWRAP$/m, admin);
});
