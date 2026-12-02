// SPDX-License-Identifier: AGPL-3.0-only
// LaunchAgent macOS : ~/Library/LaunchAgents/dev.noyau.server.plist, démarré à l'ouverture de session.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
export const kind = "launchd";
export const LABEL = "dev.noyau.server";
export const MARKER = "<!-- Généré par « noyau service install » -->";

export const unitPath = ({ home = os.homedir() } = {}) => path.join(home, "Library/LaunchAgents", `${LABEL}.plist`);
const domain = () => `gui/${os.userInfo().uid}`;
const xml = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function render({ nodePath = process.execPath, appDir, port, host, dataDir, home = os.homedir() }) {
  // launchd démarre avec un PATH minimal : Homebrew (tmux, git) doit y être.
  const pathEnv = [path.dirname(nodePath), "/opt/homebrew/bin", "/usr/local/bin", path.join(home, ".local/bin"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  // Sans port ni adresse explicites, le serveur lit <data>/server.json (« noyau config set ») : rien à réécrire ici.
  const env = { NODE_ENV: "production", ...(host ? { HOST: host } : {}), ...(port ? { PORT: String(port) } : {}), ...(dataDir ? { NOYAU_DATA_DIR: dataDir } : {}), PATH: [...new Set(pathEnv)].join(":") };
  const log = path.join(home, "Library/Logs/noyau.log");
  return `<?xml version="1.0" encoding="UTF-8"?>
${MARKER}
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${xml(nodePath)}</string><string>server/index.js</string></array>
  <key>WorkingDirectory</key><string>${xml(appDir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env).map(([key, value]) => `    <key>${key}</key><string>${xml(value)}</string>`).join("\n")}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>AbandonProcessGroup</key><true/>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
}

async function ownedOrAbsent(file, force) {
  const current = await fs.readFile(file, "utf8").catch(() => null);
  if (current !== null && !current.includes(MARKER) && !force) throw new Error(`${file} existe déjà et n'a pas été créé par noyau ; relance avec --force pour le remplacer.`);
}

export async function install(options, { run = execFileAsync, home = os.homedir() } = {}) {
  const file = unitPath({ home });
  await ownedOrAbsent(file, options.force);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.mkdir(path.join(home, "Library/Logs"), { recursive: true });
  await fs.writeFile(file, render({ ...options, home }));
  await run("launchctl", ["bootout", `${domain()}/${LABEL}`]).catch(() => {});
  await run("launchctl", ["bootstrap", domain(), file]);
  return { kind, file };
}

export async function uninstall({ force = false } = {}, { run = execFileAsync, home = os.homedir() } = {}) {
  const file = unitPath({ home });
  await ownedOrAbsent(file, force);
  await run("launchctl", ["bootout", `${domain()}/${LABEL}`]).catch(() => {});
  const removed = await fs.rm(file).then(() => true, () => false);
  return { kind, file, removed };
}

export async function status({ run = execFileAsync, home = os.homedir() } = {}) {
  const file = unitPath({ home });
  const installed = await fs.access(file).then(() => true, () => false);
  const output = await run("launchctl", ["print", `${domain()}/${LABEL}`], { timeout: 5000 }).then(({ stdout }) => String(stdout), () => "");
  const state = output.match(/^\s*state = (\S+)/m)?.[1] || (output ? "chargé" : "absent");
  return { kind, file, installed, active: installed && state === "running", state: installed ? state : "non installé" };
}

export const restartCommand = () => ["launchctl", ["kickstart", "-k", `${domain()}/${LABEL}`]];
