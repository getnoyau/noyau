// SPDX-License-Identifier: AGPL-3.0-only
// The person's own service file (launchd or systemd): copied before each change, then replaced in one step.
import fs from "node:fs/promises";
import path from "node:path";

const BACKUPS_KEPT = 5;

// The copy stays out of ~/Library/LaunchAgents: launchd loads every file it finds there. It may hold secrets.
export async function keepCopy(dataDir, file, stamp = Date.now()) {
  const folder = path.join(dataDir, "backups", "service");
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const extension = path.extname(file);
  const copy = path.join(folder, `${path.basename(file, extension)}-${new Date(stamp).toISOString().replace(/[:.]/g, "-")}${extension}`);
  await fs.copyFile(file, copy);
  await fs.chmod(copy, 0o600);
  for (const old of (await fs.readdir(folder)).sort().slice(0, -BACKUPS_KEPT)) await fs.rm(path.join(folder, old), { force: true });
  return copy;
}

// With the rights it had, and through a link to where it really is. The temporary name is not one launchd loads.
export async function replaceFile(file, content, check = async () => {}) {
  const target = await fs.realpath(file);
  const { mode } = await fs.stat(target);
  const next = `${target}.noyau-new`;
  try {
    await fs.writeFile(next, content, { mode });
    await fs.chmod(next, mode);
    await check(next);
    await fs.rename(next, target);
  } finally {
    await fs.rm(next, { force: true });
  }
}
