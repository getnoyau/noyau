// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { reapTmuxClients, TerminalRegistry, terminatePid, waitForPidExit } from "./process-reaper.js";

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

test("attach clients of another tmux server in the same cgroup are left alone", async () => {
  const unit = "/user.slice/app.slice/tests.scope";
  const root = await fakeProc({
    10: { comm: "node", args: ["node", "apps/server/index.js"], cgroup: unit },
    11: { comm: "tmux: client", args: ["tmux", "-u", "attach-session", "-t", "=a"], cgroup: unit, env: { TMUX_TMPDIR: "/mine" } },
    12: { comm: "tmux: client", args: ["tmux", "-u", "attach-session", "-t", "=b"], cgroup: unit, env: { TMUX_TMPDIR: "/other" } },
    13: { comm: "tmux: client", args: ["tmux", "-u", "-S", "/other.sock", "attach-session", "-t", "=c"], cgroup: unit, env: { TMUX_TMPDIR: "/mine" } },
  });
  const killed = [];
  assert.equal(await reapTmuxClients({ proc: root, self: 10, kill: (pid) => killed.push(pid), tmuxTmpdir: "/mine" }), 1);
  assert.deepEqual(killed, [11]);
  await fs.rm(root, { recursive: true, force: true });
});

test("without a cgroup of its own nothing is reaped", async () => {
  const root = await fakeProc({
    10: { comm: "node", args: ["node"], cgroup: "/" },
    11: { comm: "tmux: client", args: ["tmux", "attach-session"], cgroup: "/" },
  });
  assert.equal(await reapTmuxClients({ proc: root, self: 10, kill: () => assert.fail("must not kill") }), 0);
  await fs.rm(root, { recursive: true, force: true });
});

test("terminatePid escalates to SIGKILL when SIGTERM is ignored", async () => {
  const child = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); process.stdout.write('ready'); setInterval(() => {}, 1000)"], { stdio: ["ignore", "pipe", "ignore"] });
  await new Promise((resolve) => child.stdout.once("data", resolve));
  const exited = new Promise((resolve) => child.once("exit", (_code, signal) => resolve(signal)));
  assert.equal(await terminatePid(child.pid, { timeoutMs: 200 }), true);
  assert.equal(await exited, "SIGKILL");
});

test("closeAll hangs up every tracked terminal and waits for it", async () => {
  const children = [0, 1].map(() => spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }));
  const registry = new TerminalRegistry();
  for (const child of children) registry.track({ pid: child.pid, kill: (signal) => child.kill(signal), onExit: () => {} });
  assert.equal(await registry.closeAll(2000), 2);
  assert.equal(registry.size, 0);
  for (const child of children) assert.equal(await waitForPidExit(child.pid, 500), true);
});
