// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { reapTmuxClients, terminatePid } from "./process-reaper.js";

async function fakeProc(entries) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-reaper-"));
  for (const [pid, { comm, args, cgroup, env = {} }] of Object.entries(entries)) {
    await fs.mkdir(path.join(root, pid));
    await fs.writeFile(path.join(root, pid, "comm"), `${comm}\n`);
    await fs.writeFile(path.join(root, pid, "cmdline"), args.join("\0"));
    await fs.writeFile(path.join(root, pid, "cgroup"), `0::${cgroup}\n`);
    await fs.writeFile(path.join(root, pid, "environ"), Object.entries(env).map(([key, value]) => `${key}=${value}\0`).join(""));
  }
  return root;
}

test("only attach clients of this service's cgroup are reaped, never tmux servers", async () => {
  const unit = "/user.slice/app.slice/noyau.service";
  const root = await fakeProc({
    10: { comm: "node", args: ["node", "apps/server/index.js"], cgroup: unit },
    11: { comm: "tmux: client", args: ["tmux", "-u", "-S", "/s", "attach-session", "-t", "=a"], cgroup: unit, env: { TMUX_TMPDIR: "/t" } },
    12: { comm: "tmux: server", args: ["tmux", "-u", "-S", "/s", "new-session", "-d"], cgroup: unit },
    13: { comm: "tmux: client", args: ["tmux", "attach-session"], cgroup: "/user.slice/other.scope" },
    14: { comm: "tmux: client", args: ["tmux", "-S", "/s", "list-sessions"], cgroup: unit },
  });
  const killed = [];
  assert.equal(await reapTmuxClients({ proc: root, self: 10, kill: (pid, signal) => killed.push([pid, signal]), socketArgs: ["-S", "/s"], tmuxTmpdir: "/t" }), 1);
  assert.deepEqual(killed, [[11, "SIGTERM"]]);
  await fs.rm(root, { recursive: true, force: true });
});

test("terminatePid escalates to SIGKILL when SIGTERM is ignored", async () => {
  const child = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); process.stdout.write('ready'); setInterval(() => {}, 1000)"], { stdio: ["ignore", "pipe", "ignore"] });
  await new Promise((resolve) => child.stdout.once("data", resolve));
  const exited = new Promise((resolve) => child.once("exit", (_code, signal) => resolve(signal)));
  assert.equal(await terminatePid(child.pid, { timeoutMs: 200 }), true);
  assert.equal(await exited, "SIGKILL");
});
