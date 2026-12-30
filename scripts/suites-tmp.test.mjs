// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { landBatch, QueueStop } from "./merge-queue-batch.mjs";
import { checkTmpSpace, createRunTmpDir, GATE_TMP_PREFIX, hasUserQuota, isRunTmpDir, processesIn, removeDeadRunTmpDirs, removeRunTmpDir, SUITES_TMP_PREFIX } from "./suites-tmp.mjs";

const GB = 1024 ** 3;
const onLinux = { skip: process.platform !== "linux" && "reads /proc, like the CI machine it runs on" };
const MODULE_URL = new URL("./suites-tmp.mjs", import.meta.url).href;

function tmpRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nytmp-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

const isAlive = (pid) => {
  try { return !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, "utf8")); } catch { return false; }
};

test("a run's temp folder goes with its files and the detached processes that use it", onLinux, async (t) => {
  const root = tmpRoot(t);
  const dir = createRunTmpDir(SUITES_TMP_PREFIX, root);
  fs.mkdirSync(path.join(dir, "playwright_firefoxdev_profile-x"));
  const browser = spawn("sleep", ["60"], { env: { ...process.env, TMPDIR: dir }, detached: true, stdio: "ignore" });
  const other = spawn("sleep", ["60"], { env: { ...process.env, TMPDIR: `${dir}0` }, detached: true, stdio: "ignore" });
  t.after(() => { for (const child of [browser, other]) child.kill("SIGKILL"); });
  await Promise.all([browser, other].map((child) => new Promise((resolve) => child.once("spawn", resolve))));
  assert.equal(removeRunTmpDir(dir), null);
  assert.equal(fs.existsSync(dir), false);
  assert.equal(isAlive(browser.pid), false);
  assert.equal(isAlive(other.pid), true, "a process of another folder is left alone");
});

test("only the named folders of dead runs are swept", onLinux, (t) => {
  const root = tmpRoot(t);
  const make = (prefix) => spawnSync(process.execPath, ["--input-type=module", "-e", `import { createRunTmpDir } from ${JSON.stringify(MODULE_URL)}; process.stdout.write(createRunTmpDir(${JSON.stringify(prefix)}, ${JSON.stringify(root)}));`], { encoding: "utf8" }).stdout;
  const dead = [make(SUITES_TMP_PREFIX), make(GATE_TMP_PREFIX)];
  const alive = createRunTmpDir(SUITES_TMP_PREFIX, root);
  const reusedPid = createRunTmpDir(GATE_TMP_PREFIX, root);
  fs.writeFileSync(path.join(reusedPid, ".noyau-run-owner"), `${process.pid} 1`);
  const kept = ["playwright_firefoxdev_profile-a", "noyau-suites-notes", "noyau-suites-0123456789", "noyau-gate-00000000"].map((name) => path.join(root, name));
  for (const folder of kept) fs.mkdirSync(folder);
  const target = path.join(root, "target");
  fs.cpSync(dead[0], target, { recursive: true });
  const link = path.join(root, "noyau-suites-11111111");
  fs.symlinkSync(target, link);
  assert.deepEqual(removeDeadRunTmpDirs(root).sort(), [...dead, reusedPid].sort());
  for (const folder of [alive, target, link, ...kept]) assert.ok(fs.existsSync(folder), folder);
  assert.match(removeRunTmpDir(kept[0]), /not a run's temp folder/);
  assert.ok(fs.existsSync(kept[0]));
});

test("sockets fit in a run's temp folder", onLinux, async (t) => {
  const longest = path.join("noyau-access-routes-AbCdEf", "data", "strict-sandbox-net", "0123456789ab", "proxy.sock");
  // npm test uses the run's folder as it is, so paths are no longer than in its own noyau-test-run-XXXXXX.
  for (const prefix of [SUITES_TMP_PREFIX, GATE_TMP_PREFIX]) assert.ok(`${prefix}01234567`.length <= "noyau-test-run-XXXXXX".length);
  const dir = createRunTmpDir(SUITES_TMP_PREFIX, "/tmp");
  t.after(() => removeRunTmpDir(dir));
  const socket = path.join(dir, longest);
  fs.mkdirSync(path.dirname(socket), { recursive: true });
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(socket, resolve));
  await new Promise((resolve) => server.close(resolve));
});

test("npm test uses the run's folder as it is and leaves its deletion to the run", onLinux, (t) => {
  const root = tmpRoot(t);
  const dir = createRunTmpDir(SUITES_TMP_PREFIX, root);
  const file = path.join(root, "probe.test.mjs");
  const seen = path.join(root, "seen.txt");
  fs.writeFileSync(file, `import fs from "node:fs"; import os from "node:os"; fs.writeFileSync(${JSON.stringify(seen)}, os.tmpdir());`);
  const env = { ...process.env, TMPDIR: dir };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, [path.join(import.meta.dirname, "run-tests.mjs"), file], { encoding: "utf8", env });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.readFileSync(seen, "utf8"), dir);
  assert.ok(isRunTmpDir(dir) && fs.existsSync(dir));
});

test("a run is refused under the minimum, quota included, and starts when the space cannot be read", () => {
  const check = (free, quota) => checkTmpSpace({ dir: "/tmp", minGb: 5, readFree: () => free, readQuota: () => quota });
  assert.deepEqual(check(6 * GB, Infinity), { refusal: null, warning: null });
  assert.match(check(3.2 * GB, Infinity).refusal, /^not started: 3\.2 GB left in \/tmp, 5 GB needed\./);
  assert.match(check(9 * GB, 1 * GB).refusal, /^not started: 1\.0 GB left in \/tmp under this account's quota, 5 GB needed\./);
  const broken = () => { throw new Error("no python3"); };
  const noQuota = checkTmpSpace({ dir: "/tmp", minGb: 5, readFree: () => 6 * GB, readQuota: broken });
  assert.deepEqual(noQuota, { refusal: null, warning: "quota of /tmp unknown (no python3): not checked" });
  assert.equal(checkTmpSpace({ dir: "/tmp", minGb: 5, readFree: broken, readQuota: broken }).refusal, null);
  assert.ok(checkTmpSpace({ dir: "/tmp", minGb: 5, readFree: () => GB, readQuota: broken }).refusal, "what could be read still counts");
});

test("the quota is looked for on the file system that holds the folder", () => {
  const mounts = "/dev/sda / ext4 rw 0 0\ntmpfs /tmp tmpfs rw,nosuid,usrquota 0 0\ntmpfs /tmpfoo tmpfs rw 0 0\n";
  assert.equal(hasUserQuota(mounts, "/tmp"), true);
  assert.equal(hasUserQuota(mounts, "/tmp/noyau-suites-01234567"), true);
  assert.equal(hasUserQuota(mounts, "/tmpfoo"), false);
  assert.equal(hasUserQuota(mounts, "/home"), false);
});

test("a gate without enough space says so, gives no verdict and starts nothing", onLinux, (t) => {
  const root = tmpRoot(t);
  const gate = spawnSync(process.execPath, [path.join(import.meta.dirname, "merge-gate.mjs"), JSON.stringify({ sha: "a".repeat(40), base: "b".repeat(40) })], {
    encoding: "utf8", input: "", env: { ...process.env, TMPDIR: root, NOYAU_MERGE_GATE_ROOT: path.join(root, "gate"), NOYAU_MIN_TMP_GB: "1000000" },
  });
  assert.equal(gate.status, 4, gate.stderr);
  assert.match(gate.stderr, /not started: [\d.]+ GB left in .*, 1000000 GB needed/);
  assert.doesNotMatch(gate.stdout, /VERDICT/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test("a gate that did not start stops the queue: no branch is ejected", async () => {
  const ejected = [];
  const ops = {
    prepare: async (entries) => ({ kept: entries, refused: [] }),
    gate: async () => { throw new QueueStop("the gate did not run: not started: 1.0 GB left"); },
    eject: async (entry) => { ejected.push(entry); },
  };
  await assert.rejects(landBatch(["a"], ops), /not started: 1\.0 GB left/);
  assert.deepEqual(ejected, []);
});

const hasOfflineGroup = process.platform === "linux" && spawnSync("sg", ["noyau-offline", "-c", "true"], { stdio: "ignore" }).status === 0;

test("what a browser test leaves behind is found although its group hides it", { skip: !hasOfflineGroup && "no noyau-offline group on this machine" }, async (t) => {
  const dir = createRunTmpDir(GATE_TMP_PREFIX, tmpRoot(t));
  const start = (cwd, tmp = "/") => spawn("sg", ["noyau-offline", "-c", `echo $$; exec env 'TMPDIR=${tmp}' sleep 60`], { cwd, detached: true, stdio: ["ignore", "pipe", "ignore"] });
  const children = [start(dir), start("/", dir), start("/")];
  const pids = await Promise.all(children.map((child) => new Promise((resolve) => child.stdout.once("data", (text) => resolve(Number(text))))));
  t.after(() => { for (const pid of pids) try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } });
  assert.throws(() => fs.readlinkSync(`/proc/${pids[0]}/cwd`), { code: "EACCES" });
  assert.deepEqual(processesIn([dir]).filter((pid) => pids.includes(pid)), [pids[0]]);
  assert.equal(removeRunTmpDir(dir), null);
  assert.deepEqual(pids.map(isAlive), [false, false, true], "a process of another folder is left alone");
});

test("a browser run keeps the temporary folder of its run inside its network group", { skip: !hasOfflineGroup && "no noyau-offline group on this machine" }, (t) => {
  const dir = tmpRoot(t);
  const script = path.join(dir, "run.mjs");
  fs.writeFileSync(script, `import { enterOfflineGroup } from ${JSON.stringify(new URL("../e2e/helpers/offline.mjs", import.meta.url).href)};\nawait enterOfflineGroup();\nconsole.log(process.env.TMPDIR);\n`);
  const env = { ...process.env, TMPDIR: dir };
  delete env.TEST_WORKER_INDEX;
  assert.equal(spawnSync(process.execPath, [script], { encoding: "utf8", env }).stdout.trim(), dir);
});
