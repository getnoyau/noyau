// SPDX-License-Identifier: AGPL-3.0-only
// `noyau doctor` : diagnostic lisible, une solution par problème. Chaque contrôle est injectable pour les tests.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import platform from "./platform/index.js";
import { findBinary, systemStatus, agentsStatus, BASE_SETUP_AGENTS, NODE_MIN, nodeSupported } from "./setup-status.js";

const execFileAsync = promisify(execFile);
const exists = (file) => fs.access(file).then(() => true, () => false);
export { NODE_MIN, nodeSupported };

const ok = (id, label, detail = "") => ({ id, level: "ok", label, detail });
const warn = (id, label, fix, detail = "") => ({ id, level: "warn", label, detail, fix });
const fail = (id, label, fix, detail = "") => ({ id, level: "error", label, detail, fix });

/** Prérequis bloquants de `noyau start` (npx sur une machine nue) : message lisible plutôt que « spawn tmux ENOENT ». */
export async function startBlockers({ env = process.env, home = os.homedir(), implementation = platform, find = (name) => findBinary(name, { env, home }), system = null } = {}) {
  const missing = [];
  for (const [bin, why] of [["tmux", "les agents tournent dans tmux"], ["git", "projets et worktrees"]]) if (!(await find(bin))) missing.push([bin, why]);
  if (!missing.length) return [];
  const sys = system || await systemStatus({ env, home, implementation }).catch(() => null);
  return missing.map(([bin, why]) => `${bin} est requis (${why}) : ${packageCommand(sys, bin)}`);
}

/** Commande d'installation d'un paquet selon le système, ou null. */
function packageCommand(system, pkg) {
  if (system?.packageManager === "brew") return `brew install ${pkg}`;
  if (system?.packageManager === "apt") return `sudo apt install -y ${pkg}`;
  if (system?.packageManager === "dnf") return `sudo dnf install -y ${pkg}`;
  if (system?.packageManager === "pacman") return `sudo pacman -S --needed ${pkg}`;
  if (system?.packageManager === "zypper") return `sudo zypper install ${pkg}`;
  return `installe ${pkg} avec le gestionnaire de paquets du système`;
}

export async function runDoctor({
  appDir,
  dataDir = path.join(os.homedir(), ".noyau", "data"),
  port = 4242,
  home = os.homedir(),
  env = process.env,
  node = process.versions.node,
  implementation = platform,
  find = (name) => findBinary(name, { env, home }),
  system = null,
  probe = async () => null,
  service = () => implementation.service.status(),
  agents = () => agentsStatus({ home, env, agents: BASE_SETUP_AGENTS }),
  loadPty = () => import("node-pty"),
  freeBytes = async (dir) => { const stat = await fs.statfs(dir); return stat.bavail * stat.bsize; },
  run = execFileAsync,
  config = {},
} = {}) {
  const container = Boolean(env.NOYAU_CONTAINER);
  const sys = system || await systemStatus({ env, home, implementation }).catch(() => null);
  const checks = [];
  checks.push(nodeSupported(node) ? ok("node", `Node ${node}`) : fail("node", `Node ${node} trop ancien`, `installe Node ${NODE_MIN} ou plus : relance l'installeur, ou « nvm install 22 »`));

  for (const [bin, why, level] of [["git", "projets et worktrees", "error"], ["tmux", "les agents tournent dans tmux", "error"], ["openssl", "certificat HTTPS local (téléphone, terminal, notifications)", "warn"]]) {
    const found = await find(bin);
    if (found) checks.push(ok(bin, bin));
    else checks.push((level === "error" ? fail : warn)(bin, `${bin} absent (${why})`, packageCommand(sys, bin)));
  }

  if (appDir) {
    const built = await exists(path.join(appDir, "dist", "index.html"));
    checks.push(built ? ok("build", "Interface construite") : fail("build", "Interface non construite", `npm --prefix "${appDir}" run build`));
    try { await loadPty(); checks.push(ok("pty", "Terminal (node-pty)")); }
    catch (error) { checks.push(fail("pty", "Module terminal node-pty illisible", `npm --prefix "${appDir}" ci --include=dev (outils de compilation requis : ${packageCommand(sys, sys?.packageManager === "apt" ? "build-essential" : "make")})`, error.message.split("\n")[0])); }
  }

  try {
    await fs.mkdir(dataDir, { recursive: true });
    const probeFile = path.join(dataDir, `.doctor-${process.pid}`);
    await fs.writeFile(probeFile, "");
    await fs.rm(probeFile, { force: true });
    checks.push(ok("data", `Données : ${dataDir}`));
    const free = await freeBytes(dataDir).catch(() => null);
    if (free !== null && free < 1024 ** 3) checks.push(warn("disk", `Moins de 1 Go libre (${Math.round(free / 1024 ** 2)} Mo)`, "libère de l'espace disque : les agents, builds et sauvegardes en ont besoin"));
  } catch (error) {
    checks.push(fail("data", `Dossier de données inaccessible : ${dataDir}`, `vérifie les droits : sudo chown -R "$USER" "${dataDir}"`, error.code || error.message));
  }

  const tls = path.join(dataDir, "tls", "server-cert.pem");
  if (config.behindProxy) checks.push(config.publicUrl ? ok("https", `HTTPS assuré par le reverse proxy : ${config.publicUrl}`) : warn("https", "Mode reverse proxy sans URL publique", "noyau config set public-url https://noyau.example.com"));
  else if (env.NOYAU_TLS_CERT || await exists(tls)) checks.push(ok("https", "Certificat HTTPS local"));
  else checks.push(warn("https", "Pas encore de certificat HTTPS local", "il est créé au démarrage si openssl est présent : installe openssl puis « noyau service restart »"));

  const state = await Promise.resolve().then(service).catch(() => null);
  const url = await probe(port);
  if (url) checks.push(ok("server", `Serveur : ${url}`));
  else if (state?.installed) checks.push(fail("server", `Le service est installé mais rien ne répond sur le port ${port}`, implementation.name === "darwin" ? "consulte ~/Library/Logs/noyau.log, puis « noyau service restart »" : "journalctl --user -u noyau -n 50, puis « noyau service restart »"));
  else checks.push(warn("server", `Rien ne répond sur le port ${port}`, container ? "docker compose up -d (ou docker start noyau)" : "« noyau service install » (démarrage automatique) ou « noyau start »"));
  // En conteneur, c'est Docker qui redémarre Noyau (restart: unless-stopped).
  if (state && implementation.service.kind && !container) {
    if (state.active) checks.push(ok("service", `Service ${state.kind} actif`));
    else if (state.installed) checks.push(warn("service", `Service ${state.kind} : ${state.state}`, "noyau service restart"));
    else checks.push(warn("service", "Pas de démarrage automatique", "noyau service install"));
  }
  if (implementation.name === "linux" && state?.installed) {
    const linger = await run("loginctl", ["show-user", os.userInfo().username, "-p", "Linger", "--value"], { timeout: 4000 }).then(({ stdout }) => String(stdout).trim(), () => "");
    if (linger && linger !== "yes") checks.push(warn("linger", "Noyau s'arrête quand tu fermes ta session", "sudo loginctl enable-linger \"$USER\""));
  }

  const engines = await Promise.resolve().then(agents).catch(() => []);
  const ready = engines.filter((agent) => agent.installed && agent.signedIn);
  for (const agent of engines) {
    if (agent.installed && agent.signedIn) checks.push(ok(`engine:${agent.id}`, `${agent.label}${agent.version ? ` ${agent.version}` : ""} connecté`));
    else if (agent.installed) checks.push(warn(`engine:${agent.id}`, `${agent.label} installé, compte non connecté`, agent.login));
  }
  if (!ready.length) {
    const first = engines.find((agent) => agent.install) || null;
    checks.push(fail("engines", "Aucun moteur d'agent prêt (Claude Code, Codex, Antigravity…)", first ? `${first.install}  puis  ${first.login}` : "installe Claude Code ou Codex", "ou depuis le navigateur : Mise en route → Moteurs"));
  }

  const binDir = path.join(home, ".local", "bin");
  if (!String(env.PATH || "").split(path.delimiter).includes(binDir) && await exists(path.join(binDir, "noyau"))) {
    checks.push(warn("path", `${binDir} n'est pas dans le PATH`, `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.${path.basename(env.SHELL || "bash")}rc`));
  }
  return checks;
}

const ICONS = { ok: "✓", warn: "!", error: "✗" };
export function formatDoctor(checks) {
  const lines = checks.map((check) => {
    const head = `${ICONS[check.level]} ${check.label}${check.detail ? ` (${check.detail})` : ""}`;
    return check.fix ? `${head}\n    → ${check.fix}` : head;
  });
  const errors = checks.filter((check) => check.level === "error").length;
  const warnings = checks.filter((check) => check.level === "warn").length;
  const count = (n, one, many) => `${n} ${n < 2 ? one : many}`;
  lines.push("", errors ? `${count(errors, "problème à corriger", "problèmes à corriger")}, ${count(warnings, "avertissement", "avertissements")}.` : warnings ? `Tout fonctionne, ${count(warnings, "point à améliorer", "points à améliorer")}.` : "Tout est prêt.");
  return lines.join("\n");
}
