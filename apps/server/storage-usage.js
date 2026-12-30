// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import platform from "./platform/index.js";
import { promisify } from "node:util";
import { writeJsonAtomic } from "./json-file.js";
import { folderAccess } from "./platform/protected-folders.js";

const run = promisify(execFile);
const SCAN_TIMEOUT_MS = 5 * 60_000;
const STALE_MS = 6 * 3_600_000;
const MAX_FOLDERS = 3000;

export async function readDisk(target = "/") {
  const stats = await fs.statfs(target);
  const kb = (blocks) => Math.round((blocks * stats.bsize) / 1024);
  const totalKb = kb(stats.blocks);
  const usedKb = kb(stats.blocks - stats.bfree);
  const availableKb = kb(stats.bavail);
  // Same computation as df: the root reserve does not count as free space.
  return { totalKb, usedKb, availableKb, percent: Math.ceil((usedKb / Math.max(1, usedKb + availableKb)) * 100) };
}

export function parseDu(stdout) {
  return String(stdout || "").split("\n").map((line) => {
    const match = line.match(/^(\d+)\s+(\/.*)$/);
    return match ? { path: match[2], kb: Number(match[1]) } : null;
  }).filter(Boolean).sort((a, b) => b.kb - a.kb).slice(0, MAX_FOLDERS);
}

export function parseDockerDf(stdout) {
  return String(stdout || "").split("\n").filter(Boolean).map((line) => {
    try {
      const row = JSON.parse(line);
      return { type: row.Type, size: row.Size, reclaimable: row.Reclaimable };
    } catch { return null; }
  }).filter(Boolean);
}

// An unmounted partition is not counted in disk usage, but it may be the space the user is looking for.
export function unmountedPartitions(lsblkJson) {
  const found = [];
  const walk = (devices = []) => {
    for (const device of devices) {
      if (device.type === "part" && !device.mountpoint && !device.mountpoints?.some(Boolean)) found.push({ name: device.name, size: device.size, fstype: device.fstype || null, label: device.label || null });
      walk(device.children);
    }
  };
  try { walk(JSON.parse(lsblkJson).blockdevices); } catch { return []; }
  return found;
}

export class StorageUsage {
  constructor({ file, now = () => Date.now(), exec = run, scanCommand = null }) {
    // Native Windows: no du, the scan returns a readable error.
    // Asked at each scan: what a Mac allows changes while the server runs.
    Object.assign(this, { file, now, exec, scanCommand: () => scanCommand || platform.diskScanCommand(folderAccess.heldNames()) || ["noyau-du-indisponible", []] });
    this.result = null;
    this.scanning = null;
    this.error = null;
  }

  async load() {
    this.result = await fs.readFile(this.file, "utf8").then(JSON.parse).catch(() => null);
  }

  async scan() {
    // du exits with an error on unreadable folders while its output stays good.
    const [command, args] = this.scanCommand();
    const du = await this.exec(command, args, { timeout: SCAN_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }).catch((error) => {
      if (error.killed || !error.stdout) throw error;
      return error;
    });
    const optional = (command, args) => this.exec(command, args, { timeout: 30_000 }).then((result) => result.stdout).catch(() => "");
    const [docker, partitions] = await Promise.all([
      optional("docker", ["system", "df", "--format", "{{json .}}"]),
      optional("lsblk", ["-J", "-o", "NAME,SIZE,TYPE,FSTYPE,LABEL,MOUNTPOINT"]),
    ]);
    const result = { scannedAt: new Date(this.now()).toISOString(), folders: parseDu(du.stdout), docker: parseDockerDf(docker), unmounted: unmountedPartitions(partitions) };
    this.result = result;
    await writeJsonAtomic(this.file, result, { space: 0, newline: false, dirMode: 0o700 });
  }

  // Answers at once: walking the disk takes time and runs at the lowest priority.
  async view({ refresh = false } = {}) {
    const stale = !this.result || this.now() - Date.parse(this.result.scannedAt) > STALE_MS;
    if ((refresh || stale) && !this.scanning) {
      this.error = null;
      this.scanning = this.scan().catch((error) => { this.error = error.message; }).finally(() => { this.scanning = null; });
    }
    return { ...(this.result || { scannedAt: null, folders: [], docker: [], unmounted: [] }), scanning: Boolean(this.scanning), error: this.error, disk: await readDisk() };
  }
}
