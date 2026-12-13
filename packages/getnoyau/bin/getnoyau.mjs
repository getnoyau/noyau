#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const INSTALL_SH_URL = "https://getnoyau.com/install.sh";
const INSTALL_PS1_URL = "https://getnoyau.com/install.ps1";
const COMPOSE_URL = "https://getnoyau.com/compose.yml";
const DOCKER_IMAGE = "ghcr.io/getnoyau/noyau:latest";

const HELP = `getnoyau — Official Noyau installer & CLI launcher

Usage:
  npx getnoyau                  Install Noyau server on this machine (Linux / macOS / Windows WSL2)
  npx getnoyau install [args]   Run the OS installer with extra flags (e.g. --beta, --main)
  npx getnoyau docker           Launch Noyau server in Docker (ghcr.io/getnoyau/noyau:latest)
  npx getnoyau compose          Download compose.yml and start with docker compose up -d
  npx getnoyau <cmd> [args]     Forward to your installed \`noyau\` CLI (status, doctor, qr, update...)

Examples:
  npx getnoyau
  npx getnoyau docker
  npx getnoyau status
  npx getnoyau doctor

Docs: https://getnoyau.com/download/
`;

function hasCommand(cmd) {
  const probe = process.platform === "win32" ? "where" : "command";
  const args = process.platform === "win32" ? [cmd] : ["-v", cmd];
  const result = spawnSync(probe, args, { stdio: "ignore", shell: process.platform !== "win32" });
  return result.status === 0;
}

function runInherit(cmd, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: "inherit", ...options });
    child.once("error", (error) => {
      console.error(`getnoyau: ${error.message}`);
      resolve(1);
    });
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function fetchText(url) {
  const response = await fetch(url, { headers: { "User-Agent": "getnoyau-cli" } });
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
  return response.text();
}

// Named install.sh so the script restarts itself under bash instead of downloading itself again.
async function withPrivateScript(name, script, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-install-"));
  try {
    const file = path.join(dir, name);
    fs.writeFileSync(file, script, { mode: 0o700, flag: "wx" });
    return await run(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function installNative(extraArgs) {
  if (process.platform === "win32") {
    console.log("Installing Noyau for Windows (WSL2)...");
    return withPrivateScript("install.ps1", await fetchText(INSTALL_PS1_URL), (file) =>
      runInherit("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file, ...extraArgs]));
  }
  console.log(`Installing Noyau server (${process.platform === "darwin" ? "macOS" : "Linux"})...`);
  return withPrivateScript("install.sh", await fetchText(INSTALL_SH_URL), (file) => runInherit("sh", [file, ...extraArgs]));
}

async function runDocker() {
  if (!hasCommand("docker")) {
    console.error("Docker is not installed or not in PATH. Install Docker first or run `npx getnoyau` for native install.");
    return 1;
  }
  console.log(`Pulling and starting ${DOCKER_IMAGE}...`);
  const code = await runInherit("docker", [
    "run", "-d",
    "--name", "noyau",
    "--restart", "unless-stopped",
    "-p", "4242:4242",
    "-p", "4243:4243",
    "-v", "noyau-data:/data",
    "-v", "noyau-home:/home/noyau",
    DOCKER_IMAGE,
  ]);
  if (code === 0) {
    console.log("\nNoyau server is starting on http://localhost:4242");
    console.log("Fetch your one-time setup code with: docker logs noyau");
  }
  return code;
}

async function runCompose() {
  if (!hasCommand("docker")) {
    console.error("Docker is not installed or not in PATH.");
    return 1;
  }
  const target = path.resolve(process.cwd(), "compose.yml");
  if (!fs.existsSync(target)) {
    console.log(`Downloading ${COMPOSE_URL} -> compose.yml`);
    const text = await fetchText(COMPOSE_URL);
    fs.writeFileSync(target, text, "utf8");
  }
  const code = await runInherit("docker", ["compose", "-f", target, "up", "-d"]);
  if (code === 0) {
    console.log("\nNoyau server is starting on http://localhost:4242");
    console.log("Fetch your one-time setup code with: docker compose logs noyau");
  }
  return code;
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (cmd === "-h" || cmd === "--help" || cmd === "help") {
    console.log(HELP);
    return 0;
  }
  if (cmd === "-v" || cmd === "--version") {
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    console.log(pkg.version);
    return 0;
  }
  if (!cmd || cmd === "install") {
    return installNative(cmd === "install" ? args.slice(1) : []);
  }
  if (cmd === "docker") return runDocker();
  if (cmd === "compose") return runCompose();

  if (hasCommand("noyau")) {
    return runInherit("noyau", args);
  }
  console.error(`Unknown command "${cmd}" and local \`noyau\` CLI is not installed yet.\nRun \`npx getnoyau\` to install Noyau, or \`npx getnoyau --help\`.`);
  return 1;
}

main().then((code) => process.exit(code ?? 0)).catch((error) => {
  console.error(`getnoyau: ${error.message}`);
  process.exit(1);
});
