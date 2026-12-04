// SPDX-License-Identifier: AGPL-3.0-only
// `noyau doctor`: readable diagnosis, one fix per problem. Each check is injectable for tests.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import platform from "./platform/index.js";
import { findBinary, systemStatus, agentsStatus, BASE_SETUP_AGENTS, NODE_MIN, nodeSupported } from "./setup-status.js";

const execFileAsync = promisify(execFile);
const exists = (file) => fs.access(file).then(() => true, () => false);
export { nodeSupported };

const ok = (id, label, detail = "") => ({ id, level: "ok", label, detail });
const warn = (id, label, fix, detail = "") => ({ id, level: "warn", label, detail, fix });
const fail = (id, label, fix, detail = "") => ({ id, level: "error", label, detail, fix });

/** Blocking prerequisites of `noyau start` (npx on a bare machine): readable message instead of "spawn tmux ENOENT". */
export async function startBlockers({ env = process.env, home = os.homedir(), implementation = platform, find = (name) => findBinary(name, { env, home }), system = null } = {}) {
  const missing = [];
  for (const [bin, why] of [["tmux", "agents run in tmux"], ["git", "projects and worktrees"]]) if (!(await find(bin))) missing.push([bin, why]);
  if (!missing.length) return [];
  const sys = system || await systemStatus({ env, home, implementation }).catch(() => null);
  return missing.map(([bin, why]) => `${bin} is required (${why}): ${packageCommand(sys, bin)}`);
}

/** Install command for a package depending on the system, or null. */
function packageCommand(system, pkg) {
  if (system?.packageManager === "brew") return `brew install ${pkg}`;
  if (system?.packageManager === "apt") return `sudo apt install -y ${pkg}`;
  if (system?.packageManager === "dnf") return `sudo dnf install -y ${pkg}`;
  if (system?.packageManager === "pacman") return `sudo pacman -S --needed ${pkg}`;
  if (system?.packageManager === "zypper") return `sudo zypper install ${pkg}`;
  return `install ${pkg} with the system package manager`;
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
  checks.push(nodeSupported(node) ? ok("node", `Node ${node}`) : fail("node", `Node ${node} too old`, `install Node ${NODE_MIN} or later: rerun the installer, or run "nvm install 22"`));

  for (const [bin, why, level] of [["git", "projects and worktrees", "error"], ["tmux", "agents run in tmux", "error"], ["openssl", "local HTTPS certificate (phone, terminal, notifications)", "warn"]]) {
    const found = await find(bin);
    if (found) checks.push(ok(bin, bin));
    else checks.push((level === "error" ? fail : warn)(bin, `${bin} missing (${why})`, packageCommand(sys, bin)));
  }

  if (appDir) {
    const built = await exists(path.join(appDir, "dist", "index.html"));
    checks.push(built ? ok("build", "Interface built") : fail("build", "Interface not built", `npm --prefix "${appDir}" run build`));
    try { await loadPty(); checks.push(ok("pty", "Terminal (node-pty)")); }
    catch (error) { checks.push(fail("pty", "Terminal module node-pty unreadable", `npm --prefix "${appDir}" ci --include=dev (build tools required: ${packageCommand(sys, sys?.packageManager === "apt" ? "build-essential" : "make")})`, error.message.split("\n")[0])); }
  }

  try {
    await fs.mkdir(dataDir, { recursive: true });
    const probeFile = path.join(dataDir, `.doctor-${process.pid}`);
    await fs.writeFile(probeFile, "");
    await fs.rm(probeFile, { force: true });
    checks.push(ok("data", `Data: ${dataDir}`));
    const free = await freeBytes(dataDir).catch(() => null);
    if (free !== null && free < 1024 ** 3) checks.push(warn("disk", `Less than 1 GB free (${Math.round(free / 1024 ** 2)} MB)`, "free up disk space: agents, builds and backups need it"));
  } catch (error) {
    checks.push(fail("data", `Data folder inaccessible: ${dataDir}`, `check permissions: sudo chown -R "$USER" "${dataDir}"`, error.code || error.message));
  }

  const tls = path.join(dataDir, "tls", "server-cert.pem");
  if (config.behindProxy) checks.push(config.publicUrl ? ok("https", `HTTPS provided by the reverse proxy: ${config.publicUrl}`) : warn("https", "Reverse proxy mode without a public URL", "noyau config set public-url https://noyau.example.com"));
  else if (env.NOYAU_TLS_CERT || await exists(tls)) checks.push(ok("https", "Local HTTPS certificate"));
  else checks.push(warn("https", "No local HTTPS certificate yet", "it is created at startup when openssl is present: install openssl, then run \"noyau service restart\""));

  const state = await Promise.resolve().then(service).catch(() => null);
  const url = await probe(port);
  if (url) checks.push(ok("server", `Server: ${url}`));
  else if (state?.installed) checks.push(fail("server", `The service is installed but nothing responds on port ${port}`, implementation.name === "darwin" ? "check ~/Library/Logs/noyau.log, then run \"noyau service restart\"" : "journalctl --user -u noyau -n 50, then run \"noyau service restart\""));
  else checks.push(warn("server", `Nothing responds on port ${port}`, container ? "docker compose up -d (or docker start noyau)" : "\"noyau service install\" (automatic start) or \"noyau start\""));
  // In a container, Docker restarts Noyau (restart: unless-stopped).
  if (state && implementation.service.kind && !container) {
    if (state.active) checks.push(ok("service", `Service ${state.kind} active`));
    else if (state.installed) checks.push(warn("service", `Service ${state.kind}: ${state.state}`, "noyau service restart"));
    else checks.push(warn("service", "No automatic start", "noyau service install"));
  }
  if (implementation.name === "linux" && state?.installed) {
    const linger = await run("loginctl", ["show-user", os.userInfo().username, "-p", "Linger", "--value"], { timeout: 4000 }).then(({ stdout }) => String(stdout).trim(), () => "");
    if (linger && linger !== "yes") checks.push(warn("linger", "Noyau stops when you log out", "sudo loginctl enable-linger \"$USER\""));
  }

  const engines = await Promise.resolve().then(agents).catch(() => []);
  const ready = engines.filter((agent) => agent.installed && agent.signedIn);
  for (const agent of engines) {
    if (agent.installed && agent.signedIn) checks.push(ok(`engine:${agent.id}`, `${agent.label}${agent.version ? ` ${agent.version}` : ""} signed in`));
    else if (agent.installed) checks.push(warn(`engine:${agent.id}`, `${agent.label} installed, account not signed in`, agent.login));
  }
  if (!ready.length) {
    const first = engines.find((agent) => agent.install) || null;
    checks.push(fail("engines", "No agent engine ready (Claude Code, Codex, Antigravity…)", first ? `${first.install}  then  ${first.login}` : "install Claude Code or Codex", "or from the browser: Getting started → Engines"));
  }

  const binDir = path.join(home, ".local", "bin");
  if (!String(env.PATH || "").split(path.delimiter).includes(binDir) && await exists(path.join(binDir, "noyau"))) {
    checks.push(warn("path", `${binDir} is not in PATH`, `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.${path.basename(env.SHELL || "bash")}rc`));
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
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  lines.push("", errors ? `${count(errors, "problem to fix", "problems to fix")}, ${count(warnings, "warning", "warnings")}.` : warnings ? `Everything works, ${count(warnings, "point to improve", "points to improve")}.` : "Everything is ready.");
  return lines.join("\n");
}
