// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export function parseSemver(text) {
  const match = String(text || "").match(/\b(\d+)\.(\d+)\.(\d+)\b/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function compareSemver(a, b) {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

// Lorsque plusieurs installations coexistent (ex. ~/.npm-global et nvm), on retient la version SemVer la plus récente.
export async function newestBinary(name, { env = process.env, home = os.homedir(), run = execFileAsync } = {}) {
  const dirs = [
    ...String(env.PATH || "").split(path.delimiter),
    path.dirname(process.execPath),
    path.join(home, ".local/bin"),
    path.join(home, ".npm-global/bin"),
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ];
  const candidates = [];
  const seenReal = new Set();
  for (const dir of [...new Set(dirs.filter(Boolean))]) {
    const candidate = path.join(dir, name);
    try {
      await fs.access(candidate, fs.constants.X_OK);
      const real = await fs.realpath(candidate).catch(() => candidate);
      if (seenReal.has(real)) continue;
      seenReal.add(real);
      candidates.push(candidate);
    } catch { /* suivant */ }
  }
  if (candidates.length === 0) return name;
  if (candidates.length === 1) return candidates[0];
  const measured = await Promise.all(candidates.map(async (bin, index) => {
    try {
      const { stdout } = await run(bin, ["--version"], { timeout: 3000, env });
      return { bin, index, version: parseSemver(stdout) };
    } catch {
      return { bin, index, version: null };
    }
  }));
  measured.sort((a, b) => compareSemver(b.version, a.version) || a.index - b.index);
  return measured[0].bin;
}
