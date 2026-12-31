// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isHeavy, withMachineLock } from "./machine-lock.mjs";

const HEAVY = [
  "npm test",
  "npm test -- apps/server/a.test.js",
  "cd ~/ci-x && npm run -s build",
  "{ [ -d node_modules ] || npm ci --silent; }",
  "tar xf - && PW_PORT=4500 npx playwright test e2e/a.spec.mjs --workers=8",
  "export PATH=$HOME/ci-node/bin:$PATH\nnode .claude/skills/verify/scripts/smoke.mjs",
  "timeout -k 5 600 xvfb-run -a npx --yes playwright test",
  "sg noyau-offline -c 'cd e2e && node ../node_modules/.bin/playwright test'",
  "bash -c \"cd ~/ci-x; npm run build:site\"",
  "for i in 1 2; do npm test; done",
  "(npm test 2>&1 | tail -5)",
  "node scripts/run-tests.mjs",
];
const LIGHT = [
  "cat ~/ci-x/playwright.txt",
  "tar cf - -C ~/ci-x .data/e2e-results/playwright/test",
  "grep -n 'npm test' ~/ci-x/t.log | tail -3",
  "echo \"npm run build; npm ci\"",
  "ls ~/ci-x/node_modules/playwright test",
  "ss -ltn # then npm test",
  "npm run lint",
  "npx playwright test --list",
  "tail -5 smoke.mjs",
  "echo it\\'s done",
];

test("npm test, builds, installs, Playwright and smoke.mjs are heavy however they are started; reading about them is not", () => {
  for (const script of HEAVY) assert.equal(isHeavy(script), true, script);
  for (const script of LIGHT) assert.equal(isHeavy(script), false, script);
});

test("a light command and one that already takes the lock are sent as they are", () => {
  for (const script of [...LIGHT, "flock ~/.suite.lock npm test", "cd ~/ci-x && flock -w 3600 /home/ci/.suite.lock npx playwright test"]) assert.equal(withMachineLock(script), script);
});

// --- With a real lock: `suites.mjs shell` through an ssh that runs the command here, in a home folder of its own.

const hasFlock = spawnSync("flock", ["--version"]).status === 0;
const SUITES = path.join(import.meta.dirname, "suites.mjs");

function fakeMachine(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-machine-lock-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  const program = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  program("ssh", 'bash -c "${@: -1}"');
  program("npm", 'cat; echo "ran npm $*"; exit 7');
  const config = path.join(home, "suites.json");
  fs.writeFileSync(config, JSON.stringify({ host: "test", integrator: "nobody" }));
  const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, NOYAU_SUITES_CONFIG: config };
  const shell = (command, input = "") => {
    const child = spawn(process.execPath, [SUITES, "shell", command], { env, stdio: ["pipe", "pipe", "pipe"] });
    const run = { child, out: "", err: "" };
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
  return { home, shell, hold };
}

const until = async (isDone) => { while (!isDone()) await new Promise((resolve) => setTimeout(resolve, 20)); };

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

test("what a heavy command leaves behind does not keep the lock", { skip: !hasFlock, timeout: 30_000 }, async (t) => {
  const { home, shell } = fakeMachine(t);
  const run = shell("sleep 20 >/dev/null 2>&1 </dev/null & echo $!; npm test");
  t.after(() => { try { process.kill(Number(run.out.split("\n")[0])); } catch { /* already gone */ } });
  assert.equal(await run.done, 7);
  assert.equal(spawnSync("flock", ["-n", path.join(home, ".suite.lock"), "true"]).status, 0);
});
