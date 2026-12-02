// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import platform from "./platform/index.js";
import { promisify } from "node:util";

const run = promisify(execFile);
const SCAN_TIMEOUT_MS = 5 * 60_000;
const STALE_MS = 6 * 3_600_000;
const MAX_FOLDERS = 3000;
const DU_ARGS = ["-c3", "nice", "-n19", "du", "-x", "-k", "-d", "6", "-t", "100M", "/"];

export async function readDisk(target = "/") {
  const stats = await fs.statfs(target);
  const kb = (blocks) => Math.round((blocks * stats.bsize) / 1024);
  const totalKb = kb(stats.blocks);
  const usedKb = kb(stats.blocks - stats.bfree);
  const availableKb = kb(stats.bavail);
  // Même calcul que df: la réserve root ne compte pas comme place disponible.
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

// Une partition non montée n'entre pas dans le disque mesuré, mais c'est souvent la place qu'on cherche.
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
  constructor({ file, now = () => Date.now(), exec = run, scanCommand = platform.diskScanCommand() }) {
    // Windows natif : pas de du, le scan renvoie une erreur lisible.
    Object.assign(this, { file, now, exec, scanCommand: scanCommand || ["noyau-du-indisponible", []] });
    this.result = null;
    this.scanning = null;
    this.error = null;
  }

  async load() {
    this.result = await fs.readFile(this.file, "utf8").then(JSON.parse).catch(() => null);
  }

  async scan() {
    // du sort en erreur sur les dossiers illisibles alors que sa sortie reste bonne.
    const [command, args] = this.scanCommand || ["ionice", DU_ARGS];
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
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    await fs.writeFile(`${this.file}.tmp`, JSON.stringify(result), { mode: 0o600 });
    await fs.rename(`${this.file}.tmp`, this.file);
  }

  // Répond tout de suite: le parcours du disque prend du temps et tourne en priorité minimale.
  async view({ refresh = false } = {}) {
    const stale = !this.result || this.now() - Date.parse(this.result.scannedAt) > STALE_MS;
    if ((refresh || stale) && !this.scanning) {
      this.error = null;
      this.scanning = this.scan().catch((error) => { this.error = error.message; }).finally(() => { this.scanning = null; });
    }
    return { ...(this.result || { scannedAt: null, folders: [], docker: [], unmounted: [] }), scanning: Boolean(this.scanning), error: this.error, disk: await readDisk() };
  }
}
