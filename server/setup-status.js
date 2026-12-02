// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import platform from "./platform/index.js";

import { setupAgents } from "./engine-registry.js";

const execFileAsync = promisify(execFile);

// Agents de base du guide, puis les moteurs du registre (server/engine-registry.js).
export const BASE_SETUP_AGENTS = [
  { id: "claude", label: "Claude Code", bin: "claude", install: "curl -fsSL https://claude.ai/install.sh | bash", login: "claude   # puis /login", docs: "https://docs.claude.com/claude-code", credentials: [".claude/.credentials.json"] },
  { id: "codex", label: "Codex", bin: "codex", install: "npm install -g @openai/codex", login: "codex login", docs: "https://developers.openai.com/codex/cli", credentials: [".codex/auth.json"] },
  { id: "antigravity", label: "Antigravity", bin: "agy", install: null, login: "agy   # connexion Google au premier lancement", docs: "https://antigravity.google", credentials: [".gemini/antigravity-cli"] },
];
export const SETUP_AGENTS = [...BASE_SETUP_AGENTS, ...setupAgents()];

const exists = (file) => fs.access(file).then(() => true, () => false);

export async function findBinary(name, { env = process.env, home = os.homedir() } = {}) {
  const dirs = [...String(env.PATH || "").split(path.delimiter), path.join(home, ".local/bin"), path.join(home, ".npm-global/bin"), path.dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/opt/homebrew/bin"];
  for (const dir of [...new Set(dirs.filter(Boolean))]) {
    const candidate = path.join(dir, name);
    try { await fs.access(candidate, fs.constants.X_OK); return candidate; } catch { /* suivant */ }
  }
  return null;
}

async function version(bin, run) {
  try {
    const { stdout } = await run(bin, ["--version"], { timeout: 4000 });
    return String(stdout).trim().split("\n")[0].slice(0, 80) || null;
  } catch { return null; }
}

// Comptes Claude gérés par Noyau : chacun a son propre dossier de configuration.
async function noyauClaudeAccounts(home) {
  const root = path.join(home, ".local/share/noyau/claude-accounts");
  try {
    const entries = await fs.readdir(root);
    for (const entry of entries) if (await exists(path.join(root, entry, ".credentials.json"))) return true;
  } catch { /* aucun */ }
  return false;
}

// providers (EngineProviders) : état déjà vérifié des moteurs du registre, qui écarte les relais d'installation (/usr/bin/copilot).
export async function agentsStatus({ home = os.homedir(), env = process.env, run = execFileAsync, agents = SETUP_AGENTS, providers = null } = {}) {
  return Promise.all(agents.map(async (agent) => {
    const known = providers?.view?.(agent.id);
    if (known) return { id: agent.id, label: agent.label, installed: Boolean(known.installed), version: known.version || null, signedIn: known.installed ? known.auth?.state === "connected" : false, install: agent.install, login: agent.login, docs: agent.docs };
    // CLAUDE_BIN, CODEX_BIN… : le binaire que le serveur lance vraiment, avant toute recherche dans le PATH.
    const forced = env[`${agent.id.toUpperCase()}_BIN`];
    const bin = forced && path.isAbsolute(forced) && (await fs.access(forced, fs.constants.X_OK).then(() => true, () => false)) ? forced : await findBinary(agent.bin, { env, home });
    let signedIn = false;
    for (const file of agent.credentials || []) if (await exists(path.join(home, file))) signedIn = true;
    if (!signedIn && agent.id === "claude") signedIn = await noyauClaudeAccounts(home);
    return { id: agent.id, label: agent.label, installed: Boolean(bin), version: bin ? await version(bin, run) : null, signedIn: bin ? signedIn : false, install: agent.install, login: agent.login, docs: agent.docs };
  }));
}

async function tailscaleState(bin, run) {
  try {
    const { stdout } = await run(bin, ["status", "--json"], { timeout: 4000 });
    const parsed = JSON.parse(stdout);
    // CertDomains : HTTPS du tailnet activé (tailscale serve / cert) ; TailscaleIPs : adresses 100.x et fd7a:.
    return { connected: parsed.BackendState === "Running", name: parsed.Self?.DNSName?.replace(/\.$/, "") || null, ips: Array.isArray(parsed.Self?.TailscaleIPs) ? parsed.Self.TailscaleIPs : [], https: Array.isArray(parsed.CertDomains) && parsed.CertDomains.length > 0 };
  } catch { return { connected: false, name: null, ips: [], https: false }; }
}

export async function remoteStatus({ home = os.homedir(), env = process.env, run = execFileAsync, netDir = undefined, implementation = platform } = {}) {
  const interfaces = await implementation.networkInterfaceNames({ netDir }).catch(() => []);
  const [wg, tailscale, cloudflared] = await Promise.all(["wg", "tailscale", "cloudflared"].map((name) => findBinary(name, { env, home })));
  const tunnelRunning = cloudflared ? await implementation.isProcessRunning("cloudflared", { run }) : false;
  return {
    // macOS : l'appli WireGuard crée des interfaces utun, indiscernables d'autres VPN ; seul « wg* » compte.
    wireguard: { installed: Boolean(wg), interfaceUp: interfaces.some((name) => /^wg/.test(name)) },
    tailscale: { installed: Boolean(tailscale), ...(tailscale ? await tailscaleState(tailscale, run) : { connected: false, name: null, ips: [], https: false }) },
    cloudflare: { installed: Boolean(cloudflared), running: tunnelRunning },
  };
}

export function lanAddresses(interfaces = os.networkInterfaces()) {
  return Object.entries(interfaces).flatMap(([name, list]) => (list || [])
    .filter((item) => item.family === "IPv4" && !item.internal && !/^(docker|br-|veth)/.test(name))
    .map((item) => item.address));
}

// Adresses où le serveur répond vraiment : aucune s'il n'écoute que la boucle locale, la sienne s'il est lié à une seule.
export function reachableLanAddresses(host, interfaces = os.networkInterfaces()) {
  const all = lanAddresses(interfaces);
  if (!host || ["0.0.0.0", "::", "*"].includes(host)) return all;
  return all.filter((address) => address === host);
}

// Commandes d'installation selon le système (process.platform, WSL2) et le gestionnaire de paquets trouvé.
const PACKAGE_MANAGERS = [
  ["apt-get", "apt", (pkgs) => `sudo apt install -y ${pkgs.join(" ")}`],
  ["dnf", "dnf", (pkgs) => `sudo dnf install -y ${pkgs.join(" ")}`],
  ["pacman", "pacman", (pkgs) => `sudo pacman -S --needed ${pkgs.join(" ")}`],
  ["zypper", "zypper", (pkgs) => `sudo zypper install ${pkgs.join(" ")}`],
];
export const INSTALL_ONE_LINERS = {
  unix: "curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh | bash",
  windows: "irm https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.ps1 | iex",
};

// pdfjs-dist (aperçu et texte des PDF) exige Node 22.13 ou plus ; même seuil dans install.sh et package.json.
export const NODE_MIN = "22.13.0";
export function nodeSupported(version, min = NODE_MIN) {
  const [a, b] = String(version).replace(/^v/, "").split(".").map(Number);
  const [x, y] = min.split(".").map(Number);
  return a > x || (a === x && b >= y);
}

export async function systemStatus({ env = process.env, home = os.homedir(), find = (name) => findBinary(name, { env, home }), implementation = platform, os: osName = implementation.name, wsl = implementation.isWsl(), node = process.versions.node } = {}) {
  const [tmux, git, service] = await Promise.all([find("tmux"), find("git"), implementation.service.status().catch(() => null)]);
  let manager = null;
  if (osName === "darwin") manager = (await find("brew")) ? { id: "brew", install: (pkgs) => `brew install ${pkgs.join(" ")}` } : null;
  else if (osName === "linux") {
    for (const [binary, id, install] of PACKAGE_MANAGERS) if (await find(binary)) { manager = { id, install }; break; }
  }
  const missing = [!tmux && "tmux", !git && "git"].filter(Boolean);
  const label = osName === "darwin" ? "macOS" : osName === "win32" ? "Windows" : wsl ? "Linux (WSL2)" : "Linux";
  return {
    os: osName,
    wsl,
    label,
    node,
    nodeOk: nodeSupported(node),
    tmux: Boolean(tmux),
    git: Boolean(git),
    packageManager: manager?.id || null,
    service: service ? { kind: service.kind, installed: service.installed, active: service.active, state: service.state } : null,
    commands: {
      oneLiner: osName === "win32" ? INSTALL_ONE_LINERS.windows : INSTALL_ONE_LINERS.unix,
      packages: missing.length ? (manager ? manager.install(missing) : osName === "darwin" ? "https://brew.sh" : null) : null,
      service: osName === "win32" ? null : "noyau service install",
      wireguard: osName === "darwin" ? "brew install wireguard-tools" : manager ? manager.install([manager.id === "apt" ? "wireguard" : "wireguard-tools"]) : null,
      tailscale: osName === "darwin" ? "brew install --cask tailscale" : osName === "win32" ? null : "curl -fsSL https://tailscale.com/install.sh | sh",
    },
  };
}
