// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";

const FILES = ["AGENTS.md", "CLAUDE.md"];
export const AGENTS_MD_MAX_CHARS = 8000;
export const AGENTS_MD_MAX_AGE_DAYS = 30;
const RENOTIFY_DAYS = 14;
const DAY = 86_400_000;

async function repoRoot(cwd) {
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
    if (stat.size > AGENTS_MD_MAX_CHARS) reasons.push(`${Math.round(stat.size / 1000)} Ko (> ${AGENTS_MD_MAX_CHARS / 1000} Ko)`);
    if (ageDays > AGENTS_MD_MAX_AGE_DAYS) reasons.push(`pas relu depuis ${ageDays} jours`);
    if (reasons.length) result.push({ file, reasons });
  }
  return result;
}

export function refreshMessage(root, stale) {
  const list = stale.map(({ file, reasons }) => `- ${path.relative(root, file)} : ${reasons.join(", ")}`).join("\n");
  return [
    "Entretien des instructions du dépôt (tâche Noyau périodique, à faire quand tu termines ton tour en cours) :",
    list,
    "Remets ces fichiers à neuf : supprime ce qui est obsolète, faux ou en double, garde uniquement les règles et commandes encore valables, vérifie chaque commande et chemin cité, vise moins de 6 Ko par fichier. Ne supprime aucune règle de sécurité (secrets, commits sans IA, déploiement). Puis commit et push.",
  ].join("\n");
}

// Toutes les 6 h : un message à un agent actif du dépôt quand AGENTS.md/CLAUDE.md devient trop gros ou trop vieux.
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
