// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { asBatchRun, asHeavyRun, asProofRun, smallRun } from "./machine-lock.mjs";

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


// A run that says when it is under way and ends when its file appears. npm is the false one: "ran npm" comes at its end.
const small = (folder, extra = "") => `mkdir -p ~/${folder} && cd ~/${folder} && ${extra}npm run build; echo "port $PW_PORT"; touch up; until [ -e end ]; do sleep 0.1; done`;
const isUp = (home, folder) => fs.existsSync(path.join(home, folder, "up"));
const end = (home, folder) => fs.writeFileSync(path.join(home, folder, "end"), "");

test("two small runs share the machine on ports of their own; a third, a full suite and an older version's run wait for both", { skip: !hasFlock, timeout: 60_000 }, async (t) => {
  const { home, shell, hold } = fakeMachine(t);
  const first = shell(small("one"));
  await until(() => isUp(home, "one"));
  const second = shell(small("two"));
  await until(() => isUp(home, "two"));
  const older = hold();
  const full = shell("echo full started; npm test");
  await until(() => full.err.includes("waits for its turn"));
  const third = shell(small("three"));
  await until(() => third.err.includes("waits for its turn"));
  end(home, "one");
  await first.done;
  // A place is free again, but the full suite came first: nothing small passes in front of it.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.deepEqual([isUp(home, "three"), full.out], [false, ""]);
  end(home, "two");
  await second.done;
  (await older)();
  await full.done;
  await until(() => isUp(home, "three"));
  end(home, "three");
  await third.done;
  assert.match(full.out, /full started/);
  const ports = [first, second].map(({ out }) => /port (\d+)/.exec(out)[1]);
  assert.notEqual(ports[0], ports[1]);
});

test("a small run waits for its own folder, for its port, for free memory and for a proof, and a killed one gives its place back", { skip: !hasFlock, timeout: 60_000 }, async (t) => {
  const { home, shell, proof, setFreeMb } = fakeMachine(t);
  const first = shell(small("one", "PW_PORT=4511 "));
  await until(() => isUp(home, "one"));
  const waitsFor = async (command, reason) => {
    const waiting = shell(command);
    await until(() => waiting.err.includes(reason));
    waiting.child.kill("SIGTERM");
    await waiting.done;
  };
  await waitsFor("cd ~/one && npm ci", "the other run in the folder one");
  await waitsFor(small("two", "PW_PORT=4511 "), "the other run on port 4511");
  setFreeMb(4900);
  await waitsFor(small("two"), "5 GB of free memory");
  setFreeMb(8000);
  const gate = proof("echo proof started");
  const late = shell(small("two"));
  await until(() => late.err.includes("the run that holds the lock"));
  assert.equal(gate.out, "");
  first.child.kill("SIGKILL");
  assert.equal(await gate.done, 0);
  await until(() => isUp(home, "two"));
  end(home, "two");
  await late.done;
});

test("only a command whose every part is known to be small, in one folder, shares the machine", () => {
  const shares = {
    "cd ~/a && npm ci && npm run build && node .claude/skills/verify/scripts/smoke.mjs": { folder: "a", port: null },
    "cd ~/a && PW_PORT=4511 npx playwright test e2e/x.spec.mjs e2e/y.spec.mjs:12 --workers=4 2>&1 | tail -5": { folder: "a", port: "4511" },
    "cd $HOME/a && npm test -- a.test.js b.test.js": { folder: "a", port: null },
  };
  for (const [command, expected] of Object.entries(shares)) assert.deepEqual(smallRun(command), expected, command);
  // suites-vm.mjs run wraps the command in a script of its own: the command decides.
  assert.match(asHeavyRun("unknown & script", "cd ~/a && npm ci"), /noyau-run small/);
  const alone = [
    "cd ~/a && npm test", "cd ~/a && npx playwright test --workers=4", "cd ~/a && npx playwright test e2e --workers=2", "cd ~/a && npx playwright test e2e/x.spec.mjs",
    "cd ~/a && npx playwright test e2e/x.spec.mjs --workers=8", "cd ~/a && npm run build && bash x.sh", "cd ~/a && npm run build && node everything.mjs",
    "cd ~/a && npm run build & cd ~/a && npm ci", "npm run build", "cd /tmp/a && npm ci", "cd ~/$d && npm ci", "cd ~/a && npm ci; cd ~/b && npm ci", "cd ~/a && npm ci; cd ../b && npm ci",
    "cd ~/a && PW_PORT=$P npx playwright test e2e/x.spec.mjs --workers=1",
  ];
  for (const command of alone) assert.equal(smallRun(command), null, command);
});
