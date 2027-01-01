// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { asBatchRun, asProofRun } from "./machine-lock.mjs";

// --- With a real lock: `suites.mjs shell` through an ssh that runs the command here, in a home folder of its own.

const hasFlock = spawnSync("flock", ["--version"]).status === 0;
const SUITES = path.join(import.meta.dirname, "suites.mjs");
const VM = path.join(import.meta.dirname, "suites-vm.mjs");

function fakeMachine(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-machine-lock-"));
  const started = [];
  // A failed test leaves its runs waiting for each other: they would keep this file open.
  t.after(() => { for (const child of started) child.kill("SIGKILL"); fs.rmSync(home, { recursive: true, force: true }); });
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  const program = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  program("ssh", 'bash -c "${@: -1}"');
  program("npm", 'cat; echo "ran npm $*"; exit 7');
  const meminfo = path.join(home, "meminfo");
  const setFreeMb = (mb) => fs.writeFileSync(meminfo, `MemTotal: 10000000 kB\nMemAvailable:   ${mb * 1024} kB\n`);
  setFreeMb(8000);
  const config = path.join(home, "suites.json");
  fs.writeFileSync(config, JSON.stringify({ host: "test", integrator: "nobody", sshKey: "none" }));
  // Commands start in the home folder, as over ssh: in the repository, a skipped "npm ci" would read its own node_modules.
  const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, NOYAU_SUITES_CONFIG: config, NOYAU_MEMINFO: meminfo };
  const shell = (command, input = "") => follow(spawn(process.execPath, [SUITES, "shell", ...[command].flat()], { cwd: home, env, stdio: ["pipe", "pipe", "pipe"] }), input);
  const proof = (command) => follow(spawn("bash", ["-c", asProofRun(command, "{}")], { cwd: home, env, stdio: ["pipe", "pipe", "pipe"] }));
  const run = (command) => follow(spawn(process.execPath, [VM, "run", "--", command], { cwd: home, env, stdio: ["pipe", "pipe", "pipe"] }));
  const batch = (command) => follow(spawn("bash", ["-c", asBatchRun(command)], { cwd: home, env, stdio: ["pipe", "pipe", "pipe"] }));
  const follow = (child, input = "") => {
    const run = { child, out: "", err: "" };
    started.push(child);
    child.stdout.on("data", (chunk) => { run.out += chunk; });
    child.stderr.on("data", (chunk) => { run.err += chunk; });
    child.stdin.end(input);
    run.done = new Promise((resolve) => child.on("close", resolve));
    return run;
  };
  // Holds the lock until release().
  const hold = async () => {
    const holder = spawn("flock", [path.join(home, ".suite.lock"), "bash", "-c", "echo held; read -r"], { stdio: ["pipe", "pipe", "ignore"] });
    t.after(() => holder.stdin.end());
    await new Promise((resolve) => holder.stdout.once("data", resolve));
    return () => holder.stdin.end();
  };
  return { home, env, shell, run, proof, batch, hold, setFreeMb };
}

// Node fails a test at its timeout but does not stop its loops: without a limit here the file never ends, and keeps the machine's lock.
const WAIT_LIMIT_MS = 45_000;
const until = async (isDone, limitMs = WAIT_LIMIT_MS) => {
  for (const end = Date.now() + limitMs; !isDone();) {
    if (Date.now() > end) throw new Error(`still not true after ${limitMs} ms: ${isDone}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

test("a heavy command waits for the lock, then gets its stdin and gives its exit code", { skip: !hasFlock, timeout: 30_000 }, async (t) => {
  const { shell, hold } = fakeMachine(t);
  const release = await hold();
  const heavy = shell("cat && npm test -- 'it'\\''s'", "sent through stdin\n");
  await until(() => heavy.err.includes("waits for its turn"));
  assert.equal(heavy.out, "");
  const light = shell("cat", "a copy\n");
  assert.equal(await light.done, 0);
  assert.equal(light.out, "a copy\n");
  assert.equal(heavy.out, "");
  release();
  assert.equal(await heavy.done, 7);
  assert.equal(heavy.out, "sent through stdin\nran npm test -- it's\n");
});

test("a command that takes the lock by itself does not wait for itself", { skip: !hasFlock, timeout: 30_000 }, async (t) => {
  const run = fakeMachine(t).shell("flock ~/.suite.lock npm test");
  assert.equal(await run.done, 7);
  assert.equal(run.out, "ran npm test\n");
});

