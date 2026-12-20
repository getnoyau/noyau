// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Walks a project's folder for the readers that only take facts out of it (links, brand): no hidden, vendor or build folder.
import fs from "node:fs/promises";
import path from "node:path";

const SKIPPED_DIRS = new Set(["node_modules", "bower_components", "vendor", "third_party", "dist", "build", "out", "target", "coverage", "pods", "deriveddata", "venv", "__pycache__", "tmp", "logs", "cache", "dumps", "backups", "site-packages", "test-results", "playwright-report"]);
const ENTRIES_MAX = 120_000;
const BUDGET_MS = 6_000;

/**
 * One walk with a time budget: `truncated` says that something was left out.
 * @param {{ clock?: () => number, budgetMs?: number, skipDir?: (name: string) => boolean }} [options]
 */
export function projectWalk({ clock = () => Date.now(), budgetMs = BUDGET_MS, skipDir = () => false } = {}) {
  const deadline = clock() + budgetMs;
  const state = { truncated: false, late: () => clock() > deadline, files };
  return state;

  /**
   * Files whose name is accepted. Breadth first: a README or a site footer comes before deep folders if the time runs out.
   * @param {string[]} roots
   * @param {(name: string) => boolean} accept
   */
  async function* files(roots, accept) {
    const seen = new Set();
    let entries = 0;
    const queue = (await Promise.all(roots.map((root) => fs.realpath(root).catch(() => null)))).flatMap((root) => (root ? [{ root, dir: root }] : []));
    while (queue.length) {
      const { root, dir } = /** @type {{ root: string, dir: string }} */ (queue.shift());
      if (seen.has(dir)) continue;
      seen.add(dir);
      for (const item of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        entries += 1;
        if (entries > ENTRIES_MAX || state.late()) { state.truncated = true; return; }
        // Hidden entries hold settings and secrets (.env, .git). Symbolic links are neither files nor folders here.
        if (item.name.startsWith(".")) continue;
        const file = path.join(dir, item.name);
        if (item.isDirectory()) {
          const name = item.name.toLowerCase();
          if (!SKIPPED_DIRS.has(name) && !skipDir(name)) queue.push({ root, dir: file });
        } else if (item.isFile() && accept(item.name)) yield { root, file, name: item.name, relative: path.relative(root, file) };
      }
    }
  }
}

// O_NOFOLLOW: an agent may swap the file for a link between the listing and the read. Empty when it cannot be read or is too big.
/**
 * @param {string} file
 * @param {number} maxBytes
 */
export async function readPlainFile(file, maxBytes) {
  let handle;
  try {
    handle = await fs.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const stat = await handle.stat();
    return stat.isFile() && stat.size <= maxBytes ? await handle.readFile("utf8") : "";
  } catch {
    return "";
  } finally {
    await handle?.close();
  }
}
