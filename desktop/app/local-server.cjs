// SPDX-License-Identifier: AGPL-3.0-only
// Démarre le Noyau de cette machine quand il ne répond pas : commande `noyau` (macOS, Linux) ou WSL2 (Windows).
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFile } = require("node:child_process");

function noyauCommand(home = os.homedir(), exists = fs.existsSync) {
  const found = [path.join(home, ".local/bin/noyau"), "/opt/homebrew/bin/noyau", "/usr/local/bin/noyau"].find((file) => exists(file));
  return found || null;
}

function wslAvailable() {
  return new Promise((resolve) => {
    execFile("wsl.exe", ["--list", "--quiet"], { windowsHide: true, timeout: 8000, encoding: "utf16le" }, (error, stdout) => {
      resolve(!error && String(stdout).replace(/\0/g, "").trim().length > 0);
    });
  });
}

/** Ce que l'app sait faire ici, pour la page de connexion. */
async function localOptions(platform = process.platform) {
  if (platform === "win32") return (await wslAvailable()) ? { kind: "wsl", label: "Démarrer Noyau dans WSL" } : { kind: "install", label: "Installer Noyau (WSL2)" };
  return noyauCommand() ? { kind: "cli", label: "Démarrer Noyau sur cette machine" } : { kind: "install", label: "Installer Noyau" };
}

/** Lance sans attendre ; le processus survit à l'app (les agents tournent dans tmux, pas dans la fenêtre). */
function startLocal({ port, logFile, platform = process.platform }) {
  const out = fs.openSync(logFile, "a");
  let child;
  if (platform === "win32") {
    // Le service systemd de WSL lance Noyau ; ce processus garde la distribution éveillée (comme la tâche planifiée d'install.ps1).
    child = spawn("wsl.exe", ["--exec", "sleep", "infinity"], { detached: true, windowsHide: true, stdio: ["ignore", out, out] });
  } else {
    const command = noyauCommand();
    if (!command) throw new Error("Commande noyau introuvable : installe Noyau d'abord.");
    // Shell de connexion : PATH complet (node de Homebrew, nvm…) même lancé depuis le Finder.
    const shell = process.env.SHELL || (platform === "darwin" ? "/bin/zsh" : "/bin/bash");
    child = spawn(shell, ["-lc", 'exec "$0" start --port "$1"', command, String(port)], { detached: true, stdio: ["ignore", out, out] });
  }
  child.unref();
  fs.closeSync(out);
  return child.pid;
}

module.exports = { noyauCommand, localOptions, startLocal, wslAvailable };
