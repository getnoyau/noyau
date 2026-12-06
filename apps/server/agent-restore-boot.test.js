// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { hasTmux, startServer } from "./test-support/real-server.js";

// Unit tests never booted with saved agents: a startup ordering or import error emptied the whole list after a reboot.
test("a server restart brings back the saved agents, asleep ones included", { skip: !hasTmux, timeout: 180_000 }, async (t) => {
  const idle = new Date(Date.now() - 2 * 3600_000).toISOString();
  const server = await startServer(t, {
    prepare: async ({ dir, data }) => {
      const sessions = JSON.parse(await fs.readFile(path.join(data, "sessions.json"), "utf8"));
      sessions["noyau-agent-boot-shell"] = { profileId: "alex", name: "Shell", assistant: "shell", cwd: dir, autoRestore: true };
      sessions["noyau-agent-boot-asleep"] = { profileId: "alex", name: "Asleep", assistant: "claude", cwd: dir, autoRestore: true, agentState: "available", agentStateUpdatedAt: idle };
      await fs.writeFile(path.join(data, "sessions.json"), JSON.stringify(sessions));
    },
  });
  const env = { PATH: process.env.PATH, HOME: path.join(server.dir, "home"), TMUX_TMPDIR: path.join(server.dir, "tmux") };
  const live = () => spawnSync("tmux", ["list-sessions", "-F", "#{session_name}"], { env, encoding: "utf8" }).stdout || "";
  for (const deadline = Date.now() + 30_000; Date.now() < deadline && !(live().includes("noyau-agent-boot-shell") && live().includes("noyau-agent-boot-asleep"));) await new Promise((resolve) => setTimeout(resolve, 250));
  assert.match(live(), /noyau-agent-boot-shell/);
  assert.match(live(), /noyau-agent-boot-asleep/);
});
