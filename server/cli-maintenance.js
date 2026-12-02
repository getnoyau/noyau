// SPDX-License-Identifier: AGPL-3.0-only
// `noyau update` et `noyau uninstall`. Les commandes passent par `run` (injectable) : rien ne s'exécute dans les tests.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { applyRelease, capture, installKind, spawnRun } from "./release-update.js";
import { compareSemver, fetchLatestRelease, updateRepo } from "./update-check.js";

export const defaultPrefix = (home = os.homedir(), env = process.env) => env.NOYAU_HOME || path.join(home, ".noyau");

export { spawnRun };

const isInside = (child, parent) => { const relative = path.relative(parent, child); return relative && !relative.startsWith("..") && !path.isAbsolute(relative); };

/**
 * `noyau update` et le bouton de l'Administration : même chemin sûr (release-update.js).
 * Passe sur l'étiquette de la dernière release (signature ou commit vérifiés) ; jamais sur la branche,
 * sauf `main: true` (`noyau update --main`), l'ancien suivi de branche réservé aux installations sans release.
 */
export async function update({
  appDir, dataDir = null, implementation, run = spawnRun, read = capture, log = console.log, restart = true,
  env = process.env, fetchImpl = fetch, release = null, channel = "stable", health = null, progress, main = false,
  healthTimeoutMs, healthIntervalMs,
}) {
  if (main) return followBranch({ appDir, implementation, run, log, restart });
  const repo = updateRepo(env);
  const kind = await installKind({ appDir, dataDir, env, repo, read });
  if (!kind.inPlace) throw Object.assign(new Error(`${kind.reason}${kind.command && kind.command !== "noyau update" ? ` Commande : ${kind.command}` : ""}`), { code: "refused", kind });
  const before = await readVersion(appDir);
  const target = release || await fetchLatestRelease({ repo, channel, fetchImpl });
  if (!target) throw Object.assign(new Error(`Aucune release publiée sur ${repo}. Pour suivre la branche principale : noyau update --main.`), { code: "refused" });
  if (compareSemver(target.version, before) <= 0) return { before, after: before, restarted: false, upToDate: true };
  // Sans service (lancé par « noyau start ») : mise à jour sans redémarrage, l'utilisateur relance lui-même.
  const service = restart ? await implementation.service.status().catch(() => null) : null;
  const result = await applyRelease({
    appDir, dataDir, tag: target.tag, expectedCommit: target.commit || null, currentVersion: before, implementation,
    restart: Boolean(restart && service?.installed && implementation.service.restartCommand?.()),
    health, run, read, log, progress, healthTimeoutMs, healthIntervalMs,
  });
  return { before, after: result.to, restarted: result.restarted, backup: result.backup?.dir || null, verified: result.verified };
}

/** Suivi de branche (git pull) : installations de développement ou dépôts sans release. */
async function followBranch({ appDir, implementation, run, log, restart }) {
  if (!(await fs.access(path.join(appDir, ".git")).then(() => true, () => false))) throw new Error(`${appDir} n'est pas un dépôt git : réinstalle avec l'installeur.`);
  const before = await readVersion(appDir);
  await run("git", ["-C", appDir, "pull", "--ff-only"], { log });
  await run("env", ["NOYAU_SKIP_PREPARE=1", "npm", "--prefix", appDir, "ci", "--include=dev", "--no-audit", "--no-fund"], { log });
  await run("npm", ["--prefix", appDir, "run", "build"], { log });
  const after = await readVersion(appDir);
  let restarted = false;
  const state = await implementation.service.status().catch(() => null);
  const command = implementation.service.restartCommand?.();
  if (restart && state?.installed && command) { await run(command[0], command[1], { log }); restarted = true; }
  return { before, after, restarted };
}

async function readVersion(appDir) {
  return JSON.parse(await fs.readFile(path.join(appDir, "package.json"), "utf8").catch(() => "{}")).version || null;
}

/** Processus en cours (pid, ligne de commande) : /proc sous Linux (ps absent des systèmes minimaux), ps sous macOS. */
export async function listProcesses() {
  if (process.platform === "win32") return [];
  if (process.platform === "linux") {
    const pids = (await fs.readdir("/proc").catch(() => [])).filter((name) => /^\d+$/.test(name));
    const rows = await Promise.all(pids.map(async (pid) => ({ pid: Number(pid), command: (await fs.readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")).split("\0").join(" ").trim() })));
    return rows.filter((row) => row.command);
  }
  return new Promise((resolve) => execFile("ps", ["-ax", "-o", "pid=,command="], { maxBuffer: 1 << 24 }, (error, stdout) => {
    if (error) return resolve([]);
    resolve(stdout.split("\n").map((line) => line.trim().match(/^(\d+)\s+(.*)$/)).filter(Boolean).map(([, pid, command]) => ({ pid: Number(pid), command })));
  }));
}

/** Serveurs lancés hors service (nohup de l'installeur sans systemd) depuis cette application, sauf ce processus. */
export async function strayServers(appDir, processes = listProcesses) {
  const entry = path.join(path.resolve(appDir), "bin", "noyau.mjs");
  return (await processes()).filter(({ pid, command }) => pid !== process.pid && command.includes(entry) && /\sstart(\s|$)/.test(command));
}

/** La commande `noyau` posée par l'installeur pour cette application : lien (anciennes versions) ou lanceur sh. */
async function installerLink(link, appDir) {
  const inside = (target) => path.resolve(path.dirname(link), target).startsWith(path.resolve(appDir) + path.sep);
  const target = await fs.readlink(link).catch(() => null);
  if (target) return inside(target);
  const text = await fs.readFile(link, "utf8").catch(() => "");
  if (!text.includes("# noyau: lanceur de l'installeur")) return false;
  return text.includes(`"${path.join(path.resolve(appDir), "bin", "noyau.mjs")}"`);
}

/**
 * Désinstalle : service, commande `noyau`, application. Les données restent sauf avec purge.
 * Un dossier qui n'est pas dans le préfixe de l'installeur (dépôt de développement) n'est jamais supprimé.
 */
export async function uninstall({ appDir, implementation, home = os.homedir(), env = process.env, purge = false, force = false, log = console.log, processes = listProcesses, kill = process.kill }) {
  const prefix = defaultPrefix(home, env);
  const done = [];
  if (implementation.service.kind) {
    const result = await implementation.service.uninstall({ force }).catch((error) => ({ error }));
    if (result.error) log(`Service conservé : ${result.error.message}`);
    else if (result.removed) done.push(`service ${result.file}`);
  }
  if (isInside(path.resolve(appDir), prefix)) {
    for (const { pid } of await strayServers(appDir, processes)) {
      try { kill(pid, "SIGTERM"); done.push(`serveur (processus ${pid})`); } catch { /* déjà arrêté */ }
    }
  }
  const link = path.join(home, ".local", "bin", "noyau");
  if (await installerLink(link, appDir)) {
    await fs.rm(link, { force: true }); done.push(link);
    // Ligne PATH ajoutée par l'installeur (marquée « # noyau: PATH »), seulement si la commande était la nôtre.
    for (const rc of [".bashrc", ".zshrc"].map((name) => path.join(home, name))) {
      const text = await fs.readFile(rc, "utf8").catch(() => null);
      if (!text?.includes("# noyau: PATH")) continue;
      await fs.writeFile(rc, text.replace(/\n?[^\n]*# noyau: PATH[^\n]*/g, ""));
      done.push(`PATH dans ${rc}`);
    }
  }
  const resolvedApp = path.resolve(appDir);
  if (isInside(resolvedApp, prefix)) { await fs.rm(resolvedApp, { recursive: true, force: true }); done.push(resolvedApp); }
  else log(`Application laissée en place : ${resolvedApp} n'a pas été installé par l'installeur (${prefix}).`);
  const data = path.join(prefix, "data");
  if (purge) {
    if (await fs.access(data).then(() => true, () => false)) { await fs.rm(data, { recursive: true, force: true }); done.push(data); }
    await fs.rmdir(prefix).catch(() => {});
  } else if (await fs.access(data).then(() => true, () => false)) log(`Données conservées : ${data} (supprime-les avec « noyau uninstall --purge »).`);
  return { removed: done };
}
