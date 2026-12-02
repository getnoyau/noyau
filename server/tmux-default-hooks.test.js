// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TmuxController } from "./tmux.js";

async function setup(shared) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-hooks-"));
  const previous = process.env.HOME;
  process.env.HOME = dir;
  await fs.mkdir(path.join(dir, ".claude"), { recursive: true });
  if (shared) await fs.writeFile(path.join(dir, ".claude", "settings.json"), JSON.stringify(shared));
  const tmux = new TmuxController({ store: { get: () => null }, workspaceRoot: dir, agentSettingsRoot: path.join(dir, "agent-settings") });
  return { tmux, restore: () => { process.env.HOME = previous; return fs.rm(dir, { recursive: true, force: true }); } };
}

test("installation neuve : le compte Claude par défaut reçoit les hooks Noyau et la ligne d'état", async () => {
  const { tmux, restore } = await setup({ theme: "dark" });
  try {
    const args = await tmux.agentSettingsArgs("agent-1", null);
    assert.equal(args[0], "--settings");
    const settings = JSON.parse(await fs.readFile(args[1], "utf8"));
    for (const event of ["SessionStart", "Stop", "Notification"]) assert.match(settings.hooks[event][0].hooks[0].command, /notify-hook\.js' claude$/);
    assert.match(settings.hooks.UserPromptSubmit[0].hooks[0].command, /todo-track-hook\.js/);
    assert.match(settings.statusLine.command, /^\/bin\/bash .*claude-statusline\.sh/);
  } finally { await restore(); }
});

test("hooks déjà présents dans ~/.claude/settings.json : rien n'est ajouté en double", async () => {
  const notify = { hooks: [{ type: "command", command: "/usr/bin/node /srv/noyau/server/notify-hook.js claude" }] };
  const { tmux, restore } = await setup({ hooks: { SessionStart: [notify], Stop: [notify], Notification: [notify], UserPromptSubmit: [{ hooks: [{ type: "command", command: "node /srv/noyau/server/todo-track-hook.js" }] }] }, statusLine: { type: "command", command: "x" } });
  try { assert.deepEqual(await tmux.agentSettingsArgs("agent-2", null), []); }
  finally { await restore(); }
});
