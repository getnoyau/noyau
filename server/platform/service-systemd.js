// SPDX-License-Identifier: AGPL-3.0-only
// Service utilisateur systemd (Linux, WSL2 avec systemd actif) : ~/.config/systemd/user/noyau.service
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
export const kind = "systemd";
export const MARKER = "# Généré par « noyau service install »";
export const UNIT = "noyau.service";

export const unitPath = ({ home = os.homedir() } = {}) => path.join(home, ".config/systemd/user", UNIT);

const quote = (value) => /[\s"\\]/.test(value) ? `"${String(value).replace(/(["\\])/g, "\\$1")}"` : value;

export function render({ nodePath = process.execPath, appDir, port, host, dataDir, home = os.homedir() }) {
  const pathEnv = [path.dirname(nodePath), path.join(home, ".local/bin"), path.join(home, ".npm-global/bin"), "/usr/local/bin", "/usr/bin", "/bin"];
  // Sans port ni adresse explicites, le serveur lit <data>/server.json (« noyau config set ») : rien à réécrire ici.
  const env = { NODE_ENV: "production", ...(host ? { HOST: host } : {}), ...(port ? { PORT: String(port) } : {}), ...(dataDir ? { NOYAU_DATA_DIR: dataDir } : {}), PATH: [...new Set(pathEnv)].join(":") };
  return [
    MARKER,
    "[Unit]",
    "Description=Noyau",
    "After=network.target",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${appDir}`,
    `ExecStart=${quote(nodePath)} server/index.js`,
    ...Object.entries(env).map(([key, value]) => `Environment=${quote(`${key}=${value}`)}`),
    "Restart=on-failure",
    "RestartSec=3",
    // Les agents tmux survivent au redémarrage du serveur.
    "KillMode=process",
    "UMask=0077",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

async function ownedOrAbsent(file, force) {
  const current = await fs.readFile(file, "utf8").catch(() => null);
  if (current !== null && !current.startsWith(MARKER) && !force) throw new Error(`${file} existe déjà et n'a pas été créé par noyau ; relance avec --force pour le remplacer.`);
}

export async function install(options, { run = execFileAsync, home = os.homedir() } = {}) {
  const file = unitPath({ home });
  await ownedOrAbsent(file, options.force);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, render({ ...options, home }));
  await run("systemctl", ["--user", "daemon-reload"]);
  await run("systemctl", ["--user", "enable", UNIT]);
  // restart, not start: a reinstall must load the new code and ports (launchd does the same with bootout + bootstrap).
  await run("systemctl", ["--user", "restart", UNIT]);
  // Sans « linger », le service s'arrête à la déconnexion ; sans droit suffisant, on continue.
  const linger = await run("loginctl", ["enable-linger", os.userInfo().username]).then(() => true, () => false);
  return { kind, file, linger };
}

export async function uninstall({ force = false } = {}, { run = execFileAsync, home = os.homedir() } = {}) {
  const file = unitPath({ home });
  await ownedOrAbsent(file, force);
  await run("systemctl", ["--user", "disable", "--now", UNIT]).catch(() => {});
  const removed = await fs.rm(file).then(() => true, () => false);
  await run("systemctl", ["--user", "daemon-reload"]).catch(() => {});
  return { kind, file, removed };
}

export async function status({ run = execFileAsync, home = os.homedir() } = {}) {
  const file = unitPath({ home });
  const installed = await fs.access(file).then(() => true, () => false);
  const state = await run("systemctl", ["--user", "is-active", UNIT], { timeout: 5000 }).then(({ stdout }) => String(stdout).trim(), (error) => String(error.stdout || "").trim() || "inconnu");
  return { kind, file, installed, active: installed && state === "active", state: installed ? state : "non installé" };
}

export const restartCommand = () => ["systemctl", ["--user", "restart", UNIT]];
