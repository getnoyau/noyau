// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";

const BYTES_PER_MB = 2 ** 20;
const readNumber = async (file) => { const text = (await fs.readFile(file, "utf8").catch(() => "")).trim(); return /^\d+$/.test(text) ? Number(text) : null; };

/**
 * Memory left, in MB, before the tightest limit of this process's cgroup and its parents; Infinity without a limit.
 * File cache counts as free, as in the kernel's MemAvailable: reading files must not look like pressure.
 */
export async function cgroupHeadroomMb({ proc = "/proc", cgroupRoot = "/sys/fs/cgroup" } = {}) {
  const own = /^0::(\/.*)$/m.exec(await fs.readFile(path.join(proc, "self/cgroup"), "utf8").catch(() => ""))?.[1];
  let headroomMb = Infinity;
  for (let current = own; current && current !== "/"; current = path.dirname(current)) {
    const directory = path.join(cgroupRoot, current);
    const limits = (await Promise.all(["memory.high", "memory.max"].map((name) => readNumber(path.join(directory, name))))).filter((value) => value !== null);
    if (!limits.length) continue;
    const [used, stat] = await Promise.all([readNumber(path.join(directory, "memory.current")), fs.readFile(path.join(directory, "memory.stat"), "utf8").catch(() => "")]);
    if (used === null) continue;
    const cache = [...stat.matchAll(/^(?:active|inactive)_file (\d+)$/gm)].reduce((sum, [, bytes]) => sum + Number(bytes), 0);
    headroomMb = Math.min(headroomMb, Math.max(0, Math.round((Math.min(...limits) - used + cache) / BYTES_PER_MB)));
  }
  return headroomMb;
}
