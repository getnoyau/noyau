// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { folderAccess } from "./platform/protected-folders.js";

const FILES = ["AGENTS.md", "CLAUDE.md"];
const AGENTS_MD_MAX_CHARS = 8000;
const AGENTS_MD_MAX_AGE_DAYS = 30;
const RENOTIFY_DAYS = 14;
const DAY = 86_400_000;

async function repoRoot(cwd) {
  if (folderAccess.isHeld(cwd)) return null;
  let dir = path.resolve(cwd);
  for (;;) {
    if (await fs.stat(path.join(dir, ".git")).catch(() => null)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export async function staleInstructionFiles(root, now = Date.now()) {
  const result = [];
  for (const name of FILES) {
    const file = path.join(root, name);
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    const ageDays = Math.floor((now - stat.mtimeMs) / DAY);
    const reasons = [];
    if (stat.size > AGENTS_MD_MAX_CHARS) reasons.push(`${Math.round(stat.size / 1000)} KB (> ${AGENTS_MD_MAX_CHARS / 1000} KB)`);
    if (ageDays > AGENTS_MD_MAX_AGE_DAYS) reasons.push(`not reviewed for ${ageDays} days`);
    if (reasons.length) result.push({ file, reasons });
  }
  return result;
}

function refreshMessage(root, stale) {
  const list = stale.map(({ file, reasons }) => `- ${path.relative(root, file)}: ${reasons.join(", ")}`).join("\n");
  return [
    "Repository instruction maintenance (recurring Noyau task; do this when you finish your current turn):",
    list,
    "Refresh these files: remove obsolete, incorrect, or duplicate material, keep only rules and commands that still apply, verify each referenced command and path, and aim for less than 6 KB per file. Do not remove any safety rules (secrets, no AI attribution in commits, deployment). Then commit and push.",
  ].join("\n");
}

// Every 6 h: a message to an active agent of the repo when AGENTS.md/CLAUDE.md gets too big or too old.
export class AgentsMdRefresher {
  constructor({ list, send, state }) {
    this.list = list; this.send = send; this.state = state;
  }

  async run(now = Date.now()) {
    const notified = { ...(this.state.get() || {}) };
    const byRoot = new Map();
    for (const session of await this.list()) {
      if (!["claude", "codex"].includes(session.assistant) || !session.cwd) continue;
      const root = await repoRoot(session.cwd);
      if (root && !byRoot.has(root)) byRoot.set(root, session);
    }
    let sent = 0;
    for (const [root, session] of byRoot) {
      if (now - (notified[root] || 0) < RENOTIFY_DAYS * DAY) continue;
      const stale = await staleInstructionFiles(root, now);
      if (!stale.length) continue;
      try {
        await this.send(session, refreshMessage(root, stale));
        notified[root] = now; sent += 1;
      } catch (error) { console.warn(`[agents-md] ${root}: ${error.message}`); }
    }
    if (sent) await this.state.set(notified);
    return sent;
  }
}
