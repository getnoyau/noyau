// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { asHeavyRun, asLightRun, asProofRun } from "./machine-lock.mjs";
import { describe, formatLine, readLine } from "./machine-line.mjs";

// The arguments bash gets once ssh's shell has read the command.
const argvOf = (sent) => {
  const words = [...sent.matchAll(/'((?:[^']|'\\'')*)'/g)].map(([, text]) => text.replaceAll("'\\''", "'"));
  return ["bash", "-c", ...(words.length > 1 ? [words[0], "run", ...words.slice(1)] : words)];
};

test("line: the runs of every lane and of the older lock, who runs first, then by arrival", () => {
  const heavy = "cd ~/ci-a && npm run build && npx playwright test e2e/x.spec.mjs e2e/y.spec.mjs --workers=8";
  const light = "cd ~/ci-b && npx playwright test e2e/z.spec.mjs --workers=2";
  const processes = [
    { pid: 1, ppid: 0, seconds: 9000, argv: ["init"] },
    { pid: 10, ppid: 1, seconds: 400, argv: argvOf(asHeavyRun(heavy)) },
    { pid: 11, ppid: 10, seconds: 100, argv: ["bash", "-c", heavy] },
    { pid: 12, ppid: 10, seconds: 100, argv: argvOf(asHeavyRun(heavy)) },
    { pid: 20, ppid: 1, seconds: 90, argv: argvOf(asLightRun(light)) },
    { pid: 21, ppid: 20, seconds: 30, argv: ["timeout", "600", "bash", "-c", light] },
    { pid: 30, ppid: 1, seconds: 50, argv: argvOf(asHeavyRun("cd ~/ci-c && npm test")) },
    { pid: 31, ppid: 30, seconds: 1, argv: ["sleep", "0.5"] },
    { pid: 40, ppid: 1, seconds: 200, argv: ["flock", "/home/ci/.suite.lock", "bash", "-c", "cd ~/ci-d && npm ci"] },
    { pid: 50, ppid: 1, seconds: 5, argv: argvOf(asProofRun("exec node bin/merge-gate.mjs \"$1\"", '{"sha":"0123456789ab"}')) },
    { pid: 55, ppid: 1, group: 55, seconds: 4, argv: argvOf(asProofRun("exec node bin/merge-gate.mjs \"$1\"", '{"sha":"ba9876543210"}')) },
    { pid: 56, ppid: 55, group: 56, seconds: 3, argv: ["node", "bin/merge-gate.mjs", "{}"] },
    { pid: 60, ppid: 1, seconds: 5, argv: ["grep", "-E", "npm test|suite.lock"] },
  ];
  const runs = readLine(processes);
  assert.deepEqual(runs.map(({ kind, isRunning, waitedSeconds, runningSeconds, folder }) => [kind, isRunning, waitedSeconds, runningSeconds, folder]), [
    ["heavy", true, 300, 100, "ci-a"], ["light", true, 60, 30, "ci-b"], ["proof", true, 1, 3, ""], ["heavy", false, 200, null, "ci-d"], ["heavy", false, 50, null, "ci-c"], ["proof", false, 5, null, ""],
  ]);
  assert.equal(formatLine(runs, { idlePercent: 97, freeMb: 7000 }).split("\n")[0], "3 running, 3 waiting · processor 97 % idle · 7000 MB free");
  assert.match(formatLine(runs, { idlePercent: 97, freeMb: 7000 }), /^runs {2}heavy 2 min \(waited 5 min\) +ci-a +npm run build, playwright x and 1 more x8$/m);
  assert.match(runs.at(-1).what, /proof or gate of 01234567/);
});

test("line: the runs sent by a copy of suites.mjs from before the mark", () => {
  const processes = [
    { pid: 10, ppid: 1, seconds: 100, argv: ["bash", "-c", "said=\nwaits() { :; }\nexec 9>>~/.suite.lock\nruns bash -c 'cd ~/ci-a && npx playwright test -g '\\''a b'\\'''"] },
    { pid: 11, ppid: 10, seconds: 40, argv: ["bash", "-c", "cd ~/ci-a && npx playwright test -g 'a b'"] },
    { pid: 20, ppid: 1, seconds: 30, argv: ["bash", "-c", "said=\nruns timeout 600 bash -c 'cd ~/ci-b && npx playwright test'"] },
    { pid: 30, ppid: 1, seconds: 20, argv: ["bash", "-c", "exec 9>>~/.suite.lock\nif ! flock -n 9; then flock 9; fi\nbash -c 'cd ~/ci-c && timeout 90 npm test'"] },
    { pid: 40, ppid: 1, seconds: 10, argv: ["bash", "-c", "said=\nruns bash -c \"$1\" gate \"$2\"", "run", "node gate.mjs", '{"sha":"0123456789ab"}'] },
  ];
  assert.deepEqual(readLine(processes).map(({ kind, isRunning, folder }) => [kind, isRunning, folder]), [["heavy", true, "ci-a"], ["light", false, "ci-b"], ["heavy", false, "ci-c"], ["proof", false, ""]]);
});

test("line: a command without a known part is shown as it is, shortened", () => {
  assert.deepEqual(describe("cd /home/ci/x/y; node --test a.test.js"), { folder: "x/y", what: "node --test" });
  assert.equal(describe("cat a\n  b").what, "cat a b");
  assert.equal(describe("x".repeat(300)).what.length, 110);
  assert.equal(formatLine([], { idlePercent: 100, freeMb: 9000 }), "0 running, 0 waiting · processor 100 % idle · 9000 MB free");
});
