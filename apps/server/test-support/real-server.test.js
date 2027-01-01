// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { killTmuxServer, tmuxSocket } from "./killed.js";
import { hasTmux, root, startServer } from "./real-server.js";

const skip = hasTmux ? false : "tmux is missing";
const hasTmuxServer = (tmuxDir) => spawnSync("tmux", ["-S", tmuxSocket({ TMUX_TMPDIR: tmuxDir }), "list-sessions"]).status === 0;
// A process killed a moment ago stays visible until the system has collected it.
const isGone = async (pid) => {
  for (let i = 0; i < 100; i += 1) {
    try { process.kill(pid, 0); } catch { return true; }
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return false;
};

test("the tmux of a test is stopped by its own socket, even when its folder is gone: never the machine's", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-kill-tmux-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "tmux"), `#!/bin/sh\necho "$@" > '${dir}/asked'\n`, { mode: 0o755 });
  const gone = path.join(dir, "gone");
  killTmuxServer({ PATH: `${dir}:${process.env.PATH}`, TMUX_TMPDIR: gone });
  assert.equal(fs.readFileSync(path.join(dir, "asked"), "utf8"), `-S ${gone}/tmux-${process.getuid()}/default kill-server\n`);
});

test("a test file stopped from outside takes its server, its tmux and its folder with it", { skip, timeout: 120_000 }, async (t) => {
  const script = `import { spawnSync } from "node:child_process";
const { startServer } = await import(${JSON.stringify(new URL("real-server.js", import.meta.url).href)});
const server = await startServer({ after() {} });
spawnSync("tmux", ["new-session", "-d", "-s", "left", "sleep 60"], { env: server.env });
console.log(JSON.stringify({ dir: server.dir, pid: server.pid }));
setInterval(() => {}, 1000);`;
  const file = spawn(process.execPath, ["--input-type=module", "-e", script], { cwd: root, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => file.kill("SIGKILL"));
  const { dir, pid } = JSON.parse(await new Promise((resolve) => { file.stdout.once("data", resolve); }));
  const tmuxDir = path.join(dir, "tmux");
  assert.equal(hasTmuxServer(tmuxDir), true);
  const ended = new Promise((resolve) => { file.once("exit", (_code, signal) => resolve(signal)); });
  file.kill("SIGTERM");
  assert.equal(await ended, "SIGTERM");
  assert.equal(hasTmuxServer(tmuxDir), false);
  assert.equal(await isGone(pid), true);
  assert.equal(fs.existsSync(dir), false);
});

test("the cleanup stops the server of the moment, not the one a restart replaced", { skip, timeout: 120_000 }, async (t) => {
  const hooks = [];
  const server = await startServer({ after: (hook) => hooks.push(hook) });
  // Whatever fails below, no server keeps this file from ending.
  t.after(server.stop);
  await server.stop();
  await server.start();
  await hooks[0]();
  await assert.rejects(server.alex("GET", "/api/profiles", { timeoutMs: 5000 }), /ECONNREFUSED/);
  assert.equal(fs.existsSync(server.dir), false);
});
