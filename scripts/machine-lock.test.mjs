// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { asBatchRun, asLightRun, asProofRun, isCopy, isHeavy, lightProblem, withMachineLock } from "./machine-lock.mjs";

const HEAVY = [
  "npm test",
  "npm test -- apps/server/a.test.js",
  "cd ~/ci-x && npm run -s build",
  "{ [ -d node_modules ] || npm ci --silent; }",
  "cd ~/ci-x-gate && timeout 1200 node bin/merge-gate.mjs '{}'",
  "tar xf - && PW_PORT=4500 npx playwright test e2e/a.spec.mjs --workers=8",
  "export PATH=$HOME/ci-node/bin:$PATH\nnode .claude/skills/verify/scripts/smoke.mjs",
  "timeout -k 5 600 xvfb-run -a npx --yes playwright test",
  "sg noyau-offline -c 'cd e2e && node ../node_modules/.bin/playwright test'",
  "bash -c \"cd ~/ci-x; npm run build:site\"",
  "for i in 1 2; do npm test; done",
  "(npm test 2>&1 | tail -5)",
  "node scripts/run-tests.mjs",
  "T() { local s=1; \"$@\"; }; T npm ci --silent",
  "run () (\"$@\")\nrun timeout 60 npx playwright test",
  "bash ~/ci-x/run-br.sh fin reddit",
  "cd ~/ci-x && ./run.sh",
  "timeout 600 bash -x run",
  "bash -s",
  "echo \"$(npm test 2>&1 | tail -1)\"",
  "x=`npm run build`",
  "echo \"$(grep x \"$(npm ci)\")\"",
  "for r in a b; do grep x $r || npm ci; done",
  "eval \"npm test\"",
  "zsh -lc 'npm test'",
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
  "say() { echo \"$1\"; }; say done",
  "for p in $(pgrep -f \"suite.lock\"); do echo \"$(ps -o etimes= -p $p) $(tr '\\0' ' ' < /proc/$p/cmdline | grep -oE \"playwright test|npm test|npm (ci|run build)\" | head -5)\"; done | sort -rn",
  "ps -eo args | grep -E \"playwright test|npm test\" | wc -l",
  "ls ~/ci-x/*.log | xargs grep -l \"npm test\"",
  "if grep -q 'npm ci' a.log; then echo \"npm ci; npm test\"; fi",
  "while read -r l; do grep -E 'x|npm test' <<< \"$l\"; done < a.txt",
  "timeout 5 grep npm test",
  "cat run.sh",
  "bash -c 'ls run.sh'",
  "bash -lc 'cat run.sh'",
  "echo it\\'s done",
];

test("npm test, builds, installs, Playwright and smoke.mjs are heavy however they are started; reading about them is not", () => {
  for (const script of HEAVY) assert.equal(isHeavy(script), true, script);
  for (const script of LIGHT) assert.equal(isHeavy(script), false, script);
});

test("a command that is not heavy, or uses the lock in its own way, is sent as it is; a plain flock joins the common line", () => {
  for (const script of [...LIGHT, "flock -n ~/.suite.lock echo free", "exec 9>~/.suite.lock; flock 9; npm test"]) assert.equal(withMachineLock(script), script);
  for (const script of ["flock ~/.suite.lock npm test", "flock -o -w 3600 /home/ci/.suite.lock npm test", "flock $HOME/.suite.lock npm test"]) assert.equal(withMachineLock(script), withMachineLock("npm test"));
});

test("only what reads or copies files goes without the lock in suites-vm.mjs run", () => {
  for (const script of ["cd /tmp/vs-shots && tar cf - *.png | base64", "cat ~/ci-x/out.txt 2>&1 | tail -20", "tar cf - -C ~/ci-x .data/e2e-results", "ls -la ~/ci-x; date", "mkdir -p ~/ci-x && cd ~/ci-x && tar xf -", "LC_ALL=C sort a.txt", "echo $(date) $(cat a.txt | wc -l)", LIGHT.find((line) => line.startsWith("for p")), "awk '{print $1}' a.txt"]) assert.equal(isCopy(script), true, script);
  for (const script of ["npm ci", "ls && npm test", "node --test a.test.js", "echo $(npm test)", "echo `npm test`", "cat run.sh | bash", "bash run.sh", "find . -name x -exec rm {} +", "tar xf a.tar --to-command=./run", "tar cf a.tar -I ./run b", "awk 'BEGIN{system(\"npm test\")}'", "cat <(npm test)", "for f in a; do ./run $f; done", "xargs ls", "./cat", "", "rm -rf ~/ci-x"]) assert.equal(isCopy(script), false, script);
});

test("a light run has one or two Playwright workers, unit test files named one by one, and no build or install", () => {
  for (const script of ["npx playwright test e2e/a.spec.mjs --workers=2", "cd ~/ci-x && PW_PORT=4500 npx playwright test -j 1", "npx playwright test --workers 1 | tail -3", "node .claude/skills/verify/scripts/smoke.mjs", "ls", "npm test -- a.test.js", "npm test -- scripts/a.test.mjs b.test.js 2>&1 | tail -5", "npm run test -- a.test.js > a.log", "cd ~/ci-x && timeout 500 npm test -- --test-concurrency=2 a.test.js b.test.js c.test.cjs", "node --test a.test.js", "node scripts/run-tests.mjs a.test.js", "bash -c 'node --test a.test.js'", "grep 'node --test' a.log"]) assert.equal(lightProblem(script), null, script);
  for (const script of ["npx playwright test e2e/a.spec.mjs", "npx playwright test --workers=8", "npx playwright test --workers=50%", "npm run build && npx playwright test --workers=1", "npm ci", "bash run.sh", "npm test", "npm t", "npm test -- --test-concurrency=2", "npm test -- --test-concurrency=8 a.test.js", "npm test -- a.test.js b.test.js c.test.js", "npm test -- scripts", "npm test -- 'scripts/*.test.mjs'", "npm test -- $(cat list)", "npm test > a.test.js", "npm test -- a.test.js; npm test", "npm run test:all -- a.test.js", "npm run build -- a.test.js", "node --test", "bash -c 'node --test'", "timeout 60 node --test --test-concurrency=4 a.test.js", "node scripts/run-tests.mjs", "npx playwright test --workers=1; npx playwright test --workers=4"]) {
    assert.notEqual(lightProblem(script), null, script);
    assert.throws(() => asLightRun(script), /not a light run/);
  }
  assert.equal(asLightRun('grep "# SKIP" ~/ci-x/t.log | cut -c1-80'), 'grep "# SKIP" ~/ci-x/t.log | cut -c1-80');
  assert.match(asLightRun("node --test a.test.js"), /noyau-run light/);
});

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

test("a wait that never comes true ends", async () => {
  await assert.rejects(until(() => false, 50), /still not true after 50 ms/);
});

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

test("npm ci is skipped in a folder whose lock file, options and packages did not change", { skip: (!hasFlock || spawnSync("sha256sum", ["--version"]).status !== 0) && "needs flock and sha256sum", timeout: 60_000 }, async (t) => {
  const { home, shell } = fakeMachine(t);
  const folder = path.join(home, "ci-x");
  fs.mkdirSync(folder);
  const write = (file, text) => fs.writeFileSync(path.join(folder, file), text);
  write("package.json", "{}");
  write("package-lock.json", "one");
  // Like npm ci: starts from an empty node_modules, and fails when asked to.
  fs.writeFileSync(path.join(home, "bin/npm"), `#!/bin/bash\n[ "$1" = ci ] || { echo "npm $*"; exit 3; }\nrm -rf node_modules; [ ! -e fail ] || exit 9\nmkdir -p node_modules/react node_modules/@scope/part; echo installed > node_modules/.package-lock.json; echo "really installed"\n`, { mode: 0o755 });
  const ci = async (command = "npm ci --no-audit --no-fund") => { const run = shell(`cd ~/ci-x && (${command} | tail -1); exit \${PIPESTATUS[0]}`); await run.done; return run.out.trim().split(" ").slice(0, 3).join(" "); };
  assert.equal(await ci(), "really installed");
  assert.equal(await ci(), "npm ci skipped:");
  assert.equal(await ci("npm ci --silent"), "npm ci skipped:");
  assert.equal(await ci("bash -c 'npm ci'"), "npm ci skipped:");
  assert.equal(await ci("npm ci --ignore-scripts"), "really installed", "without the install scripts, the packages are not the same");
  assert.equal(await ci(), "really installed");
  write("package-lock.json", "two");
  assert.equal(await ci(), "really installed");
  write("node_modules/.package-lock.json", "npm install x");
  assert.equal(await ci(), "really installed", "a package was added since");
  assert.equal(await ci("npm ci --omit=dev"), "really installed", "an option not known here always installs");
  assert.equal(await ci(), "really installed", "and what it leaves is not trusted");
  assert.equal(await ci(), "npm ci skipped:");
  fs.rmSync(path.join(folder, "node_modules"), { recursive: true });
  assert.equal(await ci(), "really installed");
  for (const removed of ["react", "@scope/part"]) {
    fs.rmSync(path.join(folder, "node_modules", removed), { recursive: true });
    assert.equal(await ci(), "really installed", `${removed} was removed by hand`);
  }
  assert.equal(await ci(), "npm ci skipped:");
  // A failed install leaves nothing to skip, and its exit code goes through.
  write("package-lock.json", "three");
  write("fail", "");
  const failed = shell("cd ~/ci-x && npm ci");
  assert.equal(await failed.done, 9);
  fs.rmSync(path.join(folder, "fail"));
  assert.equal(await ci(), "really installed");
  const other = shell("cd ~/ci-x && npm test");
  assert.equal(await other.done, 3);
  assert.equal(other.out, "npm test\n");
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

// Marks when it starts, then lasts until its file is there.
const job = (home, name) => `echo ${name} >> ${home}/order; until [ -e ${home}/end-${name} ] || [ ! -d ${home} ]; do sleep 0.05; done; : npm test`;
const order = (home) => { try { return fs.readFileSync(path.join(home, "order"), "utf8").trim().split("\n"); } catch { return []; } };
const end = (home, name) => fs.writeFileSync(path.join(home, `end-${name}`), "");
const heavy = (home, name) => `flock ~/.suite.lock bash -c '${job(home, name)}'`;

test("a proof goes before the runs that were already waiting, and its place goes with its process", { skip: !hasFlock, timeout: 60_000 }, async (t) => {
  const { home, shell, proof } = fakeMachine(t);
  const first = shell(heavy(home, "first"));
  await until(() => order(home).length === 1);
  const waiting = [shell(heavy(home, "second")), shell(heavy(home, "third"))];
  await until(() => waiting.every((run) => run.err.includes("waits for its turn")));
  const dead = proof(job(home, "dead"));
  await until(() => spawnSync("flock", ["-n", path.join(home, ".suite-proof.lock"), "true"]).status !== 0);
  const gate = proof(job(home, "proof"));
  dead.child.kill("SIGKILL");
  await new Promise((resolve) => setTimeout(resolve, 300));
  end(home, "first");
  await until(() => order(home).length === 2);
  assert.deepEqual(order(home), ["first", "proof"]);
  for (const name of ["proof", "second", "third"]) end(home, name);
  await Promise.all([first, gate, ...waiting].map((run) => run.done));
  assert.deepEqual(order(home).slice(0, 2), ["first", "proof"]);
  assert.equal(order(home).length, 4);
});

test("a batch run goes before the heavy runs that were already waiting, after a proof, and its place goes with its process", { skip: !hasFlock, timeout: 60_000 }, async (t) => {
  const { home, shell, proof, batch } = fakeMachine(t);
  const first = shell(heavy(home, "first"));
  await until(() => order(home).length === 1);
  const waiting = [shell(heavy(home, "second")), shell(heavy(home, "third"))];
  await until(() => waiting.every((run) => run.err.includes("waits for its turn")));
  const dead = batch(job(home, "dead"));
  await until(() => dead.err.includes("waits for its turn"));
  const phone = batch(job(home, "phone"));
  await until(() => phone.err.includes("waits for its turn"));
  dead.child.kill("SIGKILL");
  const gate = proof(job(home, "proof"));
  await until(() => spawnSync("flock", ["-n", path.join(home, ".suite-proof.lock"), "true"]).status !== 0);
  await new Promise((resolve) => setTimeout(resolve, 300));
  end(home, "first");
  await until(() => order(home).length === 2);
  end(home, "proof");
  await until(() => order(home).length === 3);
  assert.deepEqual(order(home), ["first", "proof", "phone"]);
  for (const name of ["phone", "second", "third"]) end(home, name);
  await Promise.all([first, gate, phone, ...waiting].map((run) => run.done));
  assert.equal(order(home).length, 5);
});

test("light runs go beside a heavy one, two at a time, with enough memory, and never beside a proof", { skip: !hasFlock, timeout: 90_000 }, async (t) => {
  const { home, shell, proof, setFreeMb } = fakeMachine(t);
  const busy = shell(heavy(home, "heavy"));
  await until(() => order(home).length === 1);
  const light = (name) => shell(["--light", job(home, name).replace(": npm test", ":")]);
  setFreeMb(3000);
  const one = light("one");
  await until(() => one.err.includes("light run, waiting"));
  assert.deepEqual(order(home), ["heavy"]);
  setFreeMb(8000);
  await until(() => order(home).length === 2);
  const two = light("two");
  await until(() => order(home).length === 3);
  const three = light("three");
  await until(() => three.err.includes("light run, waiting"));
  // The proof waits for the light runs under way, and the one still waiting stays behind it.
  const gate = proof(job(home, "proof"));
  await until(() => spawnSync("flock", ["-n", path.join(home, ".suite-proof.lock"), "true"]).status !== 0);
  end(home, "heavy");
  await busy.done;
  end(home, "one");
  await one.done;
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.deepEqual(order(home), ["heavy", "one", "two"]);
  end(home, "two");
  await until(() => order(home).length === 4);
  assert.equal(order(home)[3], "proof");
  end(home, "proof");
  end(home, "three");
  await Promise.all([two, three, gate].map((run) => run.done));
  assert.deepEqual(order(home), ["heavy", "one", "two", "proof", "three"]);
});

test("a light run waits beside a heavy one that tests more than 48 files, and says why", { skip: !hasFlock, timeout: 120_000 }, async (t) => {
  const { home, shell } = fakeMachine(t);
  // Under its own name in the process list, as the real one, until its file is there.
  fs.writeFileSync(path.join(home, "bin", "playwright"), `#!/bin/bash\necho up >> ${home}/order\nuntil [ -e ${home}/end ] || [ ! -d ${home} ]; do sleep 0.05; done\n`, { mode: 0o755 });
  const files = (count) => Array.from({ length: count }, (_, index) => `e2e/s${index}.spec.mjs`).join(" ");
  fs.writeFileSync(path.join(home, "list"), files(49));
  for (const [args, isCrowded] of [[files(49), true], ["$(cat ~/list) --workers 8", true], ["--workers 8 > ~/log", true], [files(48), false], ["-g todo", false], ["e2e/todo", false]]) {
    for (const name of ["order", "end"]) fs.rmSync(path.join(home, name), { force: true });
    const heavy = shell(`playwright test ${args}`);
    await until(() => order(home).length === 1);
    const started = shell(["--light", "node -e 'console.log(1)'"]);
    if (isCrowded) {
      await until(() => started.err.includes("more than 48 files"));
      assert.equal(started.out, "", args.slice(0, 40));
      fs.writeFileSync(path.join(home, "end"), "");
      await heavy.done;
    }
    assert.equal(await started.done, 0);
    assert.equal(started.out, "1\n");
    fs.writeFileSync(path.join(home, "end"), "");
    await heavy.done;
  }
});

test("a heavy run is stopped at its longest time, with a message; a proof is not", { skip: !hasFlock, timeout: 60_000 }, async (t) => {
  const { home, env, shell, proof } = fakeMachine(t);
  env.NOYAU_HEAVY_MAX_SECONDS = "2";
  const stuck = shell(heavy(home, "stuck"));
  assert.equal(await stuck.done, 124);
  assert.match(stuck.err, /stopped after 0 min, the longest a heavy run may hold the machine/);
  const gate = proof(job(home, "gate"));
  await until(() => order(home).length === 2);
  await new Promise((resolve) => setTimeout(resolve, 4000));
  assert.equal(gate.child.exitCode, null);
  end(home, "gate");
  assert.equal(await gate.done, 0);
});

for (const [entry, isSkipped] of [["shell", false], ["run", process.platform !== "darwin" && "suites-vm.mjs runs on a Mac only"]]) {
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    test(`${entry === "run" ? "suites-vm.mjs run" : "suites.mjs shell"} ended by ${signal} leaves nothing waiting or running on the machine`, { skip: !hasFlock || isSkipped, timeout: 60_000 }, async (t) => {
      const machine = fakeMachine(t);
      const { home } = machine;
      const isFree = (name) => spawnSync("flock", ["-n", path.join(home, name), "true"]).status === 0;
      const running = machine[entry](heavy(home, "running"));
      await until(() => order(home).length === 1);
      const next = machine[entry](heavy(home, "next"));
      await until(() => next.err.includes("waits for its turn"));
      const last = machine[entry](heavy(home, "last"));
      await until(() => last.err.includes("waits for its turn"));
      // The one behind first: were it still in line, it would take the place the other one leaves.
      last.child.kill(signal);
      next.child.kill(signal);
      await until(() => isFree(".suite-turn.lock"));
      assert.equal(isFree(".suite.lock"), false);
      running.child.kill(signal);
      await until(() => isFree(".suite.lock"));
      const after = machine[entry]("flock ~/.suite.lock true");
      assert.equal(await after.done, 0);
      assert.deepEqual(order(home), ["running"]);
    });
  }
}

test("a run stopped before its end gets SIGINT first, then SIGTERM: Playwright closes its servers on SIGINT only", { skip: !hasFlock, timeout: 60_000 }, async (t) => {
  const { home, shell } = fakeMachine(t);
  const log = path.join(home, "signals");
  const read = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "");
  fs.writeFileSync(path.join(home, "bin", "npm"), `#!${process.execPath}
const { appendFileSync } = require("node:fs");
const say = (text) => appendFileSync(${JSON.stringify(log)}, text + "\\n");
process.on("SIGINT", () => { say("INT"); if (process.argv[2] === "ci") process.exit(130); });
process.on("SIGTERM", () => { say("TERM"); process.exit(143); });
setInterval(() => {}, 1000);
say("up");
`, { mode: 0o755 });
  // "set -m" gives npm a process group of its own, as "timeout" does.
  for (const [command, expected] of [["npm ci", "up\nINT\n"], ["npm test", "up\nINT\nTERM\n"], ["set -m; npm test & wait", "up\nINT\nTERM\n"]]) {
    fs.rmSync(log, { force: true });
    const run = shell(command);
    await until(() => read() === "up\n");
    run.child.kill("SIGTERM");
    await until(() => spawnSync("flock", ["-n", path.join(home, ".suite.lock"), "true"]).status === 0);
    assert.equal(read(), expected, command);
  }
});

test("a run stopped before its end leaves nothing behind \"timeout\" or in a server with its own group, and touches nobody else's", { skip: !hasFlock, timeout: 60_000 }, async (t) => {
  const { home, shell } = fakeMachine(t);
  const servers = path.join(home, "servers");
  const listed = () => (fs.existsSync(servers) ? fs.readFileSync(servers, "utf8").trim().split("\n").map(Number) : []);
  const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  t.after(() => listed().filter(isAlive).forEach((pid) => process.kill(pid, "SIGKILL")));
  // macOS has no timeout: this one makes a process group of its own too.
  if (spawnSync("timeout", ["--version"]).status !== 0) fs.writeFileSync(path.join(home, "bin", "timeout"), "#!/bin/bash\nset -m\nshift\n\"$@\" &\nwait\n", { mode: 0o755 });
  // Like Playwright with vite: the server is detached, and here its parent dies without closing it.
  fs.writeFileSync(path.join(home, "bin", "npm"), `#!${process.execPath}
const { spawn } = require("node:child_process");
const server = spawn(process.execPath, ["-e", "require('node:http').createServer().listen(0, '127.0.0.1')"], { detached: true, stdio: "ignore" });
require("node:fs").appendFileSync(${JSON.stringify(servers)}, server.pid + "\\n");
process.on("SIGINT", () => process.exit(130));
`, { mode: 0o755 });
  const neighbour = shell(["--light", `${path.join(home, "bin", "npm")} start`]);
  await until(() => listed().length === 1);
  const run = shell("timeout 50 npm test");
  await until(() => listed().length === 2);
  run.child.kill("SIGTERM");
  await until(() => !isAlive(listed()[1]));
  assert.equal(isAlive(listed()[0]), true, "the server of another run is left alone");
  neighbour.child.kill("SIGTERM");
  await until(() => !isAlive(listed()[0]));
});

test("a run stopped before its end leaves no child that one of its processes started on SIGINT, just before it left", { skip: !hasFlock, timeout: 60_000 }, async (t) => {
  const { home, shell } = fakeMachine(t);
  const late = path.join(home, "late");
  const up = path.join(home, "up");
  const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  t.after(() => { if (fs.existsSync(late) && isAlive(Number(fs.readFileSync(late, "utf8")))) process.kill(Number(fs.readFileSync(late, "utf8")), "SIGKILL"); });
  fs.writeFileSync(path.join(home, "bin", "npm"), `#!${process.execPath}
const fs = require("node:fs");
process.on("SIGINT", () => {
  fs.writeFileSync(${JSON.stringify(late)}, String(require("node:child_process").spawn("sleep", ["40"], { stdio: "ignore" }).pid));
  process.exit(130);
});
setInterval(() => {}, 1000);
fs.writeFileSync(${JSON.stringify(up)}, "");
`, { mode: 0o755 });
  const run = shell("npm test");
  await until(() => fs.existsSync(up));
  run.child.kill("SIGTERM");
  await until(() => spawnSync("flock", ["-n", path.join(home, ".suite.lock"), "true"]).status === 0);
  assert.equal(isAlive(Number(fs.readFileSync(late, "utf8"))), false);
});

test("suites-vm.mjs run: a copy goes out while the machine is taken, with its stdin and exit code", { skip: !hasFlock || (process.platform !== "darwin" && "suites-vm.mjs runs on a Mac only"), timeout: 30_000 }, async (t) => {
  const { home, run, hold } = fakeMachine(t);
  fs.writeFileSync(path.join(home, "shot.txt"), "picture\n");
  const release = await hold();
  const copy = run("cd ~ && cat shot.txt");
  assert.equal(await copy.done, 0);
  assert.deepEqual([copy.out, copy.err], ["picture\n", ""]);
  assert.notEqual(await run("cat ~/missing.txt").done, 0);
  release();
});

test("a proof whose queue is gone leaves the line", { skip: !hasFlock, timeout: 30_000 }, async (t) => {
  const { home, proof, hold } = fakeMachine(t);
  await hold();
  const gate = proof(`exec bash -c '${job(home, "proof")}'`);
  await until(() => spawnSync("flock", ["-n", path.join(home, ".suite-proof.lock"), "true"]).status !== 0);
  gate.child.kill("SIGKILL");
  await until(() => spawnSync("flock", ["-n", path.join(home, ".suite-proof.lock"), "true"]).status === 0);
  assert.deepEqual(order(home), []);
});
