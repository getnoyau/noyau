// SPDX-License-Identifier: AGPL-3.0-only
// Starts this machine's Noyau when it does not answer: `noyau` command (macOS, Linux) or WSL2 (Windows).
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

/** Starts without waiting; the process outlives the app (agents run in tmux, not in the window). */
function startLocal({ port, logFile, platform = process.platform }) {
  const out = fs.openSync(logFile, "a");
  let child;
  if (platform === "win32") {
    // WSL's systemd service runs Noyau; this process keeps the distribution awake (like install.ps1's scheduled task).
    child = spawn("wsl.exe", ["--exec", "sleep", "infinity"], { detached: true, windowsHide: true, stdio: ["ignore", out, out] });
  } else {
    const command = noyauCommand();
    if (!command) throw new Error("Commande noyau introuvable : installe Noyau d'abord.");
    // Login shell: full PATH (Homebrew node, nvm...) even when launched from Finder.
    const shell = process.env.SHELL || (platform === "darwin" ? "/bin/zsh" : "/bin/bash");
    child = spawn(shell, ["-lc", 'exec "$0" start --port "$1"', command, String(port)], { detached: true, stdio: ["ignore", out, out] });
  }
  child.unref();
  fs.closeSync(out);
  return child.pid;
}

module.exports = { noyauCommand, localOptions, startLocal, wslAvailable };
