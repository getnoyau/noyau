// SPDX-License-Identifier: AGPL-3.0-only
// Crash-screen rescue path: plain HTTP message into an agent pane, refused for other users' agents.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { hasTmux, startServer } from "./test-support/real-server.js";

const exec = promisify(execFile);

test("POST /api/sessions/:id/message types the text into the agent pane", { skip: !hasTmux && "tmux absent", timeout: 120_000 }, async (t) => {
  const server = await startServer(t, { prepare: ({ dir }) => fs.writeFile(path.join(dir, "home", ".zshrc"), "") });
  const tmuxEnv = { PATH: process.env.PATH, TMUX_TMPDIR: path.join(server.dir, "tmux") };
  const created = await server.alex("POST", "/api/sessions", { json: { name: "Shell", assistant: "shell", cwd: server.dir } });
  assert.equal(created.status < 300, true, JSON.stringify(created.data));
  const id = created.data.session?.id || created.data.id;

  const empty = await server.alex("POST", `/api/sessions/${id}/message`, { json: { text: "  " } });
  assert.equal(empty.status, 400);
  const foreign = await server.sam("POST", `/api/sessions/${id}/message`, { json: { text: "echo nope" } });
  assert.equal(foreign.status, 404);

  const sent = await server.alex("POST", `/api/sessions/${id}/message`, { json: { text: "echo RESCUE-$((6*7))" } });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  let screen = "";
  for (let i = 0; i < 40 && !/^RESCUE-42$/m.test(screen); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    screen = (await exec("tmux", ["capture-pane", "-p", "-t", `=${id}:0.0`], { env: tmuxEnv })).stdout;
  }
  assert.match(screen, /^RESCUE-42$/m, screen);
});
