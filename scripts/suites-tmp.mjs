// SPDX-License-Identifier: AGPL-3.0-only
// Temp folders of the CI machine's runs (suites and merge gate): each run gets its own TMPDIR, deleted when it ends,
// yields or is stopped, and none starts when the shared temp folder is nearly full. Used on Linux, copied with its callers.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const SUITES_TMP_PREFIX = "noyau-suites-";
export const GATE_TMP_PREFIX = "noyau-gate-";
// Nothing else in the shared temp folder is ever deleted: other agents use the same account.
const RUN_TMP_NAME = /^noyau-(suites|gate)-[0-9a-f]{8}$/;
// "<pid> <start time>" of the process that made the folder; the start time tells a reused pid apart.
const OWNER_FILE = ".noyau-run-owner";
const BYTES_PER_GB = 1024 ** 3;
const DEFAULT_MIN_FREE_GB = 5;
const OFFLINE_GROUP = "noyau-offline";
const KILL_WAIT_MS = 5_000;
const KILL_POLL_MS = 50;
// quotactl_fd(Q_GETQUOTA) for this account: node has no call for it, and df does not show the limit.
const QUOTA_SCRIPT = `
import ctypes, errno, os, struct, sys
libc = ctypes.CDLL(None, use_errno=True)
block = ctypes.create_string_buffer(72)
fd = os.open(sys.argv[1], os.O_RDONLY)
if libc.syscall(443, fd, 0x80000700, os.getuid(), block) != 0:
    code = ctypes.get_errno()
    if code == errno.ESRCH:
        print("0 0")
        sys.exit(0)
    sys.exit(os.strerror(code))
hard, soft, used = struct.unpack("QQQ", block.raw[:24])
print(hard * 1024, used)
`;

/** Whether dir is the own temp folder of a suite or gate run. */
export function isRunTmpDir(dir) {
  return RUN_TMP_NAME.test(path.basename(dir));
}

/** A new temp folder for one run. The name stays short: tmux and Chromium put sockets in it, limited to 107 characters. */
export function createRunTmpDir(prefix, root = os.tmpdir()) {
  const dir = path.join(root, `${prefix}${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(dir, { mode: 0o700 });
  fs.writeFileSync(path.join(dir, OWNER_FILE), `${process.pid} ${processStartTime(process.pid)}`);
  return dir;
}

/** Kills what still runs with this TMPDIR, then deletes the folder. Returns null, or why it could not. */
export function removeRunTmpDir(dir) {
  if (!dir) return null;
  if (!isRunTmpDir(dir)) return `${dir} is not a run's temp folder`;
  for (const deadline = Date.now() + KILL_WAIT_MS; ;) {
    const pids = processesUsing(dir);
    if (!pids.length) break;
    if (Date.now() > deadline) return `${dir} kept: still used by pid ${pids.join(", ")}`;
    for (const pid of pids) {
      try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, KILL_POLL_MS);
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    return null;
  } catch (error) {
    return `${dir} not deleted: ${error.message}`;
  }
}

/** Deletes the temp folders of runs that died without cleaning up. Returns the deleted folders. */
export function removeDeadRunTmpDirs(root = os.tmpdir()) {
  return fs.readdirSync(root).filter((name) => RUN_TMP_NAME.test(name)).map((name) => path.join(root, name))
    .filter((dir) => isAbandoned(dir) && removeRunTmpDir(dir) === null);
}

/**
 * Whether a run may start. refusal: too little space, the run must not start. warning: the space could not be read in
 * full, the run starts anyway. NOYAU_MIN_TMP_GB changes the minimum.
 */
export function checkTmpSpace({ dir = os.tmpdir(), minGb = minFreeGb(), readFree = readFreeSpace, readQuota = readQuotaLeft } = {}) {
  const warnings = [];
  const read = (label, reader) => {
    try { return reader(dir); } catch (error) { warnings.push(`${label} of ${dir} unknown (${error.message}): not checked`); return Infinity; }
  };
  const [free, quotaLeft] = [read("free space", readFree), read("quota", readQuota)];
  const gb = (bytes) => (bytes / BYTES_PER_GB).toFixed(1);
  const available = Math.min(free, quotaLeft);
  const refusal = available < minGb * BYTES_PER_GB
    ? `not started: ${gb(available)} GB left in ${dir}${quotaLeft < free ? " under this account's quota" : ""}, ${minGb} GB needed. Free some space there, then run again.`
    : null;
  return { refusal, warning: warnings.join("; ") || null };
}

function minFreeGb() {
  const wanted = Number.parseFloat(process.env.NOYAU_MIN_TMP_GB);
  return wanted >= 0 ? wanted : DEFAULT_MIN_FREE_GB;
}

function readFreeSpace(dir) {
  const { bavail, bsize } = fs.statfsSync(dir);
  return bavail * bsize;
}

function readQuotaLeft(dir) {
  if (!hasUserQuota(fs.readFileSync("/proc/self/mounts", "utf8"), fs.realpathSync(dir))) return Infinity;
  const result = spawnSync("python3", ["-I", "-c", QUOTA_SCRIPT, dir], { encoding: "utf8", timeout: 10_000 });
  const [limit, used] = String(result.stdout).trim().split(" ").map(Number);
  if (result.status !== 0 || !Number.isFinite(limit) || !Number.isFinite(used)) throw new Error(result.error?.message || result.stderr.trim() || "unreadable answer");
  return limit ? Math.max(0, limit - used) : Infinity;
}

/** Whether the file system holding dir was mounted with quotas per account, from the text of /proc/self/mounts. */
export function hasUserQuota(mounts, dir) {
  const holds = (point) => dir === point || dir.startsWith(point.endsWith("/") ? point : `${point}/`);
  const mount = mounts.split("\n").map((line) => line.split(" ")).filter(([, point]) => point && holds(point))
    .reduce((best, line) => (!best || line[1].length >= best[1].length ? line : best), null);
  return Boolean(mount?.[3].split(",").some((option) => option === "usrquota" || option === "quota"));
}

// Abandoned: a real folder of this account whose owner is gone and that no process uses. Without an owner file, it stays.
function isAbandoned(dir) {
  try {
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.uid !== process.getuid()) return false;
    const [pid, startTime] = fs.readFileSync(path.join(dir, OWNER_FILE), "utf8").split(" ");
    return Boolean(startTime) && processStartTime(pid) !== startTime && !processesUsing(dir).length;
  } catch {
    return false;
  }
}

function processStartTime(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  } catch {
    return null;
  }
}

/** This account's processes that this one may look into: { pid, cwd, tmp, name, mb }, mb being its resident memory. hidden: how many it may not. */
export function readProcesses() {
  const processes = [];
  let hidden = 0;
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    try {
      if (fs.statSync(`/proc/${name}`).uid !== process.getuid()) continue;
      const cwd = fs.readlinkSync(`/proc/${name}/cwd`).replace(/ \(deleted\)$/, "");
      const tmp = fs.readFileSync(`/proc/${name}/environ`, "utf8").split("\0").find((entry) => entry.startsWith("TMPDIR="))?.slice("TMPDIR=".length) || "";
      const program = path.basename(fs.readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0")[0].split(" ")[0]);
      const mb = Math.round(Number(/^VmRSS:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${name}/status`, "utf8"))?.[1] || 0) / 1024);
      processes.push({ pid: Number(name), cwd, tmp, name: program, mb });
    } catch (error) { if (error.code === "EACCES") hidden += 1; }
  }
  return { processes, hidden };
}

// Browser tests run under a group of their own (e2e/helpers/offline.mjs), and Linux shows a process only to the same group: they are
// asked for from inside it. Without this, what a browser test leaves behind is never found, nor stopped.
function allProcesses() {
  const { processes, hidden } = readProcesses();
  if (!hidden) return processes;
  const script = `import(${JSON.stringify(import.meta.url)}).then((own) => process.stdout.write(JSON.stringify(own.readProcesses().processes)))`;
  const { status, stdout } = spawnSync("sg", [OFFLINE_GROUP, "-c", `exec '${process.execPath}' -e '${script}'`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return status === 0 ? [...processes, ...JSON.parse(stdout).filter(({ pid }) => pid !== process.pid)] : processes;
}

/** Processes working in one of these folders or, with withTmp, using one as their TMPDIR: detached ones (browsers, tmux) keep both. */
export function processesIn(folders, { withTmp = false } = {}) {
  const isInside = (value) => folders.some((folder) => value === folder || value.startsWith(`${folder}/`));
  return [...new Set(allProcesses().filter(({ cwd, tmp }) => isInside(cwd) || (withTmp && isInside(tmp))).map(({ pid }) => pid))];
}

const processesUsing = (dir) => processesIn([dir], { withTmp: true });
