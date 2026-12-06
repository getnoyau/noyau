// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

// node-pty 1.1 ships its macOS spawn-helper without the execute bit and npm never adds it: every terminal then dies with posix_spawnp.
export function ensurePtyHelper({ platform = process.platform, arch = process.arch, resolve = createRequire(import.meta.url).resolve } = {}) {
  if (platform !== "darwin") return [];
  let dir;
  try { dir = path.dirname(resolve("node-pty/package.json")); } catch { return []; }
  const fixed = [];
  for (const sub of [`prebuilds/${platform}-${arch}`, "build/Release"]) {
    const helper = path.join(dir, sub, "spawn-helper");
    try {
      const { mode } = fs.statSync(helper);
      if ((mode & 0o111) === 0o111) continue;
      fs.chmodSync(helper, mode | 0o755);
      fixed.push(helper);
    } catch {}
  }
  return fixed;
}
