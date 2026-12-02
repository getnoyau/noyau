#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Runner Noyau : partage des services de cette machine (Blender, Unity, modèle local…) avec Noyau
// par une seule connexion sortante sur le port HTTPS de Noyau. Aucun port n'est ouvert ici.
import { spawn, execFileSync } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLE_SIGNATURE_FILE, Mux, PROTOCOL_VERSION, RUNNER_FILES, bundleHash, normalizeResource, verifyBundle } from "./protocol.mjs";
import { WebSocketClient, secureConnect } from "./ws-client.mjs";

export const RUNNER_VERSION = "1.0.0";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXIT_UPDATED = 75;
const EXIT_REVOKED = 78;

export function defaultConfigPath() {
  if (process.env.NOYAU_RUNNER_CONFIG) return process.env.NOYAU_RUNNER_CONFIG;
  if (process.platform === "win32") return path.join(process.env.APPDATA || os.homedir(), "noyau-runner", "config.json");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "noyau-runner", "config.json");
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "noyau-runner", "config.json");
}

export async function readConfig(file) {
  try { return JSON.parse(await fs.readFile(file, "utf8")); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

// Le jeton ne quitte ce fichier (lisible par ce seul compte) que vers Noyau, dans l'en-tête de la connexion chiffrée.
export async function writeConfig(file, config) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(temporary, file);
  await fs.chmod(file, 0o600).catch(() => {});
}

// Requête HTTP(S) minimale par-dessus la même vérification TLS que le tunnel (épinglage possible).
export async function request(base, pathname, { method = "GET", body = null, pin = null, headers = {} } = {}) {
  const url = new URL(pathname, base);
  const socket = await secureConnect(url.href, { pin });
  const payload = body == null ? null : Buffer.from(JSON.stringify(body));
  const lines = [`${method} ${url.pathname}${url.search} HTTP/1.1`, `Host: ${url.host}`, "Connection: close", "Accept: application/json", `User-Agent: noyau-runner/${RUNNER_VERSION}`, ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`)];
  if (payload) lines.push("Content-Type: application/json", `Content-Length: ${payload.length}`);
  socket.write(`${lines.join("\r\n")}\r\n\r\n`);
  if (payload) socket.write(payload);
  const chunks = [];
  await new Promise((resolve, reject) => { socket.on("data", (chunk) => chunks.push(chunk)); socket.on("end", resolve); socket.on("close", resolve); socket.on("error", reject); });
  const raw = Buffer.concat(chunks);
  const end = raw.indexOf("\r\n\r\n");
  if (end < 0) throw new Error("Réponse de Noyau illisible.");
  const [status, ...fields] = raw.subarray(0, end).toString("latin1").split("\r\n");
  const header = Object.fromEntries(fields.map((line) => [line.slice(0, line.indexOf(":")).toLowerCase(), line.slice(line.indexOf(":") + 1).trim()]));
  let content = raw.subarray(end + 4);
  if (/chunked/i.test(header["transfer-encoding"] || "")) {
    const parts = [];
    for (let offset = 0; offset < content.length;) {
      const lineEnd = content.indexOf("\r\n", offset);
      const size = parseInt(content.subarray(offset, lineEnd).toString(), 16);
      if (!size) break;
      parts.push(content.subarray(lineEnd + 2, lineEnd + 2 + size));
      offset = lineEnd + 4 + size;
    }
    content = Buffer.concat(parts);
  }
  return { status: Number(status.split(" ")[1]), headers: header, body: content };
}

const errorOf = (response) => { try { return JSON.parse(response.body.toString()).error; } catch { return `Noyau a répondu ${response.status}.`; } };

export async function pair({ url, code, pin = null, name = "", configPath = defaultConfigPath() }) {
  const base = new URL(url);
  const response = await request(base.origin, "/api/runners/pair", { method: "POST", pin, body: { code, info: { name: name || os.hostname(), hostname: os.hostname(), os: process.platform, arch: process.arch, version: RUNNER_VERSION } } });
  if (response.status !== 200) throw new Error(errorOf(response));
  const result = JSON.parse(response.body.toString());
  const previous = await readConfig(configPath);
  // Auto-update is opt-in: a re-pair keeps an explicit choice, a new pairing starts with it off.
  const autoUpdate = typeof previous?.autoUpdate === "boolean" ? previous.autoUpdate : false;
  await writeConfig(configPath, { url: base.origin, pin, runnerId: result.id, token: result.token, name: result.name, resources: previous?.resources || [], allowShell: false, autoUpdate });
  return { id: result.id, name: result.name };
}

// Logiciels reconnus pour l'assistant de partage de Noyau : port ouvert = lancé, programme trouvé = installé.
// Rien n'est partagé automatiquement : Noyau propose la commande « share », la machine décide.
export const DETECTABLE = Object.freeze([
  { app: "blender", port: 9876, bins: ["blender"], paths: { darwin: ["/Applications/Blender.app"], win32: ["C:\\Program Files\\Blender Foundation"] } },
  { app: "unity", port: 6400, bins: ["unityhub"], paths: { darwin: ["/Applications/Unity Hub.app", "/Applications/Unity"], win32: ["C:\\Program Files\\Unity Hub", "C:\\Program Files\\Unity"] } },
  { app: "ollama", port: 11434, bins: ["ollama"], paths: { darwin: ["/Applications/Ollama.app"] } },
  { app: "lmstudio", port: 1234, bins: ["lms"], paths: { darwin: ["/Applications/LM Studio.app"] } },
  { app: "llama", port: 8080, bins: ["llama-server"], paths: {} },
  { app: "comfyui", port: 8188, bins: [], paths: {} },
  { app: "uvx", port: null, bins: ["uvx"], paths: {} },
]);

function portOpen(port, timeout = 400) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (open) => { socket.destroy(); resolve(open); };
    socket.setTimeout(timeout, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function exists(file) { try { await fs.access(file); return true; } catch { return false; } }

export async function detectApps({ platform = process.platform, pathEnv = process.env.PATH || "", probe = portOpen, has = exists, catalog = DETECTABLE } = {}) {
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const suffixes = platform === "win32" ? [".exe", ".cmd", ""] : [""];
  const found = await Promise.all(catalog.map(async (item) => {
    const [running, onPath, inApps] = await Promise.all([
      item.port ? probe(item.port) : false,
      (async () => { for (const dir of dirs) for (const bin of item.bins) for (const suffix of suffixes) if (await has(path.join(dir, bin + suffix))) return true; return false; })(),
      (async () => { for (const file of item.paths[platform] || []) if (await has(file)) return true; return false; })(),
    ]);
    return running || onPath || inApps ? { app: item.app, running, installed: onPath || inApps, port: item.port } : null;
  }));
  return found.filter(Boolean);
}

// Only an explicit true enables auto-update; a missing value means off.
export const autoUpdateEnabled = (config) => config?.autoUpdate === true;

export class Runner {
  constructor({ config, configPath = null, log = console.error, dir = HERE, exit = (code) => process.exit(code), detect = null, releaseKey = undefined }) {
    Object.assign(this, { config, configPath, log, dir, exit, detect, releaseKey });
    this.stopped = false;
    this.attempt = 0;
    this.children = new Set();
  }

  resources() {
    const seen = new Set();
    return (this.config.resources || []).map(normalizeResource).filter((item) => item && item.kind !== "shell" && !seen.has(item.id) && seen.add(item.id));
  }

  // « share » et « unshare » écrivent la configuration : le runner en service se réannonce sans redémarrer.
  watchConfig(interval = 1500) {
    if (!this.configPath || this.watching) return;
    this.watching = true;
    fsSync.watchFile(this.configPath, { interval }, () => void this.reload());
  }

  async reload() {
    const next = await readConfig(this.configPath).catch(() => null);
    if (!next?.token || this.stopped) return;
    const state = () => JSON.stringify([this.resources(), autoUpdateEnabled(this.config)]);
    const before = state();
    this.config = { ...this.config, resources: next.resources || [], autoUpdate: next.autoUpdate };
    if (state() === before || !this.mux) return;
    const detected = await (this.detect || detectApps)().catch(() => []);
    this.mux?.control(this.hello(detected));
  }

  hello(detected) {
    return { type: "hello", protocol: PROTOCOL_VERSION, version: RUNNER_VERSION, hostname: os.hostname(), os: process.platform, arch: process.arch, resources: this.resources(), detected, autoUpdate: autoUpdateEnabled(this.config) };
  }

  async start() {
    this.watchConfig();
    while (!this.stopped) {
      try {
        await this.session();
        this.attempt = 0;
      } catch (error) {
        if (error.status === 401 || error.status === 403) return this.revoked();
        if (error.code === "TLS_PIN") this.log(error.message);
        else this.log(`Connexion à Noyau impossible : ${error.message}`);
      }
      if (this.stopped) break;
      const delay = Math.min(60_000, 1000 * 2 ** Math.min(this.attempt++, 6)) * (0.75 + Math.random() / 2);
      await new Promise((resolve) => { this.wake = resolve; setTimeout(resolve, delay).unref?.(); });
    }
  }

  revoked() {
    this.stopped = true;
    this.log("Noyau a révoqué ce runner (ou ne le connaît plus) : refais l'appairage depuis la page Runners.");
    this.exit(EXIT_REVOKED);
  }

  async session() {
    const url = new URL("/ws/runner", this.config.url.replace(/^http/, "ws"));
    const detected = await (this.detect || detectApps)().catch(() => []);
    return WebSocketClient.connect(url.href, { pin: this.config.pin, headers: { Authorization: `Bearer ${this.config.token}` } }).then((socket) => new Promise((resolve) => {
      this.socket = socket;
      const mux = new Mux({
        initiator: "runner",
        send: (frame) => socket.send(frame),
        onControl: (message) => this.control(mux, message),
        onOpen: (stream, wanted) => this.serve(stream, wanted),
      });
      this.mux = mux;
      socket.on("message", (data, binary) => { if (binary) mux.receive(data); });
      socket.on("error", () => {});
      socket.on("close", (code, reason) => {
        mux.close();
        this.socket = null;
        if (code === 4401) return resolve(this.revoked());
        if (!this.stopped) this.log(`Connexion à Noyau perdue${reason ? ` : ${reason}` : ""}.`);
        resolve();
      });
      mux.control(this.hello(detected));
    }));
  }

  async control(mux, message) {
    if (message.type === "ping") return mux.control({ type: "pong", t: message.t });
    if (message.type === "welcome") {
      this.attempt = 0;
      this.log(`Relié à Noyau (${this.resources().length} ressource(s) partagée(s)).`);
      if (message.bundle && autoUpdateEnabled(this.config)) await this.update(message.bundle).catch((error) => this.log(`Mise à jour impossible : ${error.message}`));
    }
  }

  // Seules les ressources de la liste blanche locale peuvent être ouvertes, quoi que Noyau demande.
  async serve(stream, wanted) {
    const resource = this.resources().find((item) => item.id === wanted?.resource);
    if (!resource) throw Object.assign(new Error("Ressource non partagée par cette machine."), { code: "not_shared" });
    if (resource.kind === "tcp") {
      const [host, port] = [resource.target.slice(0, resource.target.lastIndexOf(":")), Number(resource.target.slice(resource.target.lastIndexOf(":") + 1))];
      const socket = await new Promise((resolve, reject) => {
        const connection = net.connect({ host, port, allowHalfOpen: true }, () => resolve(connection));
        connection.once("error", (error) => reject(Object.assign(new Error(`Service local injoignable (${resource.target}) : ${error.code || error.message}.`), { code: "unreachable" })));
      });
      socket.setNoDelay(true);
      socket.on("error", () => stream.destroy());
      stream.on("error", () => socket.destroy());
      stream.on("close", () => socket.destroy());
      socket.pipe(stream).pipe(socket);
      return;
    }
    if (resource.kind === "mcp-stdio") {
      const child = spawn(resource.command, resource.args, { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
      await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", (error) => reject(Object.assign(new Error(`Commande introuvable : ${resource.command}.`), { code: "unreachable", cause: error }))); });
      this.children.add(child);
      child.on("exit", () => { this.children.delete(child); stream.end(); });
      stream.on("close", () => child.kill());
      stream.on("error", () => child.kill());
      child.stdin.on("error", () => {});
      stream.pipe(child.stdin);
      child.stdout.pipe(stream);
    }
  }

  // The server only says that an update exists: the files are installed only if the release key pinned in this runner signed them.
  async update(bundle) {
    const read = (name) => fs.readFile(path.join(this.dir, name));
    if (!bundle.hash || bundle.hash === await bundleHash(read)) return false;
    const fresh = {};
    for (const name of [...RUNNER_FILES, BUNDLE_SIGNATURE_FILE]) {
      const response = await request(this.config.url, `/api/runners/files/${name}`, { pin: this.config.pin });
      if (response.status === 404 && name === BUNDLE_SIGNATURE_FILE) throw new Error("mise à jour refusée, le paquet proposé par Noyau n'est pas signé.");
      if (response.status !== 200) throw new Error(errorOf(response));
      fresh[name] = response.body;
    }
    if (await bundleHash(async (name) => fresh[name]) !== bundle.hash) throw new Error("Fichiers reçus incohérents.");
    if (!(await verifyBundle(async (name) => fresh[name], fresh[BUNDLE_SIGNATURE_FILE].toString("utf8"), this.releaseKey))) {
      throw new Error("mise à jour refusée, le paquet n'est pas signé par la clé de release de Noyau.");
    }
    for (const name of RUNNER_FILES) {
      await fs.writeFile(path.join(this.dir, `${name}.new`), fresh[name], { mode: 0o644 });
      await fs.rename(path.join(this.dir, `${name}.new`), path.join(this.dir, name));
    }
    this.log("Runner mis à jour : redémarrage.");
    this.stop();
    this.exit(EXIT_UPDATED);
    return true;
  }

  stop() {
    this.stopped = true;
    if (this.watching) fsSync.unwatchFile(this.configPath);
    this.mux?.close("Runner arrêté.");
    this.socket?.close(1000, "Runner arrêté.");
    for (const child of this.children) child.kill();
    this.wake?.();
  }
}

// Garde le runner en vie sous launchd et Windows : relance après une panne ou une mise à jour, jamais après une révocation.
export async function supervise({ node = process.execPath, script = fileURLToPath(import.meta.url), configPath, spawnChild = spawn, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log = console.error } = {}) {
  let failures = 0;
  for (;;) {
    const started = Date.now();
    const code = await new Promise((resolve) => {
      const child = spawnChild(node, [script, "run", ...(configPath ? ["--config", configPath] : [])], { stdio: "inherit", windowsHide: true });
      child.on("error", () => resolve(1));
      child.on("exit", (exit) => resolve(exit ?? 1));
    });
    if (code === EXIT_REVOKED) { log("Runner révoqué dans Noyau : arrêt définitif."); return 0; }
    failures = code === EXIT_UPDATED || Date.now() - started > 60_000 ? 0 : failures + 1;
    await wait(Math.min(60_000, 1000 * 2 ** Math.min(failures, 6)));
  }
}

const xml = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function launchdPlist({ node, script, configPath, logFile }) {
  const args = [node, script, "supervise", "--config", configPath].map((item) => `    <string>${xml(item)}</string>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${SERVICE_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(logFile)}</string>
</dict>
</plist>
`;
}

// Lanceur sans fenêtre : le Planificateur de tâches démarre wscript, qui démarre node caché.
export function windowsLauncher({ node, script, configPath }) {
  const quote = (value) => `""${String(value).replace(/"/g, "")}""`;
  return `' Runner Noyau : lancé à l'ouverture de session, sans fenêtre.\r\nCreateObject("WScript.Shell").Run "${quote(node)} ${quote(script)} supervise --config ${quote(configPath)}", 0, False\r\n`;
}

const SERVICE_LABEL = "dev.noyau.runner";
const TASK_NAME = "Noyau Runner";

// Service lancé au démarrage : systemd (Linux), launchd (macOS), Planificateur de tâches (Windows).
export async function installService({ configPath = defaultConfigPath(), node = process.execPath, script = fileURLToPath(import.meta.url), run = execFileSync, platform = process.platform, home = os.homedir(), root = process.getuid?.() === 0 } = {}) {
  if (platform === "darwin") {
    const file = path.join(home, "Library", "LaunchAgents", `${SERVICE_LABEL}.plist`);
    const logFile = path.join(home, "Library", "Logs", "noyau-runner.log");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.mkdir(path.dirname(logFile), { recursive: true });
    await fs.writeFile(file, launchdPlist({ node, script, configPath, logFile }));
    const domain = `gui/${process.getuid?.() ?? 501}`;
    try { run("launchctl", ["bootout", `${domain}/${SERVICE_LABEL}`], { stdio: "ignore" }); } catch { /* pas encore chargé */ }
    run("launchctl", ["bootstrap", domain, file]);
    return file;
  }
  if (platform === "win32") {
    const file = path.join(path.dirname(script), "noyau-runner.vbs");
    await fs.writeFile(file, windowsLauncher({ node, script, configPath }));
    run("schtasks", ["/Create", "/F", "/SC", "ONLOGON", "/RL", "LIMITED", "/TN", TASK_NAME, "/TR", `wscript.exe "${file}"`]);
    run("schtasks", ["/Run", "/TN", TASK_NAME]);
    return file;
  }
  if (platform !== "linux") throw new Error(`Service automatique non pris en charge sur ${platform} : lance « run » au démarrage.`);
  const unitDir = root ? "/etc/systemd/system" : path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "systemd", "user");
  const unit = [
    "[Unit]", "Description=Runner Noyau", "After=network-online.target", "Wants=network-online.target", "",
    "[Service]", `ExecStart=${JSON.stringify(node)} ${JSON.stringify(script)} run`, `Environment=NOYAU_RUNNER_CONFIG=${configPath}`,
    "Restart=always", "RestartSec=3", `RestartPreventExitStatus=${EXIT_REVOKED}`, "NoNewPrivileges=yes", "",
    "[Install]", `WantedBy=${root ? "multi-user.target" : "default.target"}`, "",
  ].join("\n");
  await fs.mkdir(unitDir, { recursive: true });
  await fs.writeFile(path.join(unitDir, "noyau-runner.service"), unit);
  const ctl = root ? ["systemctl"] : ["systemctl", "--user"];
  run(ctl[0], [...ctl.slice(1), "daemon-reload"]);
  run(ctl[0], [...ctl.slice(1), "enable", "--now", "noyau-runner.service"]);
  // Sans « linger », un service utilisateur ne démarre qu'à l'ouverture de session.
  if (!root) try { run("loginctl", ["enable-linger", os.userInfo().username]); } catch { /* droit refusé : démarrage à la connexion */ }
  return path.join(unitDir, "noyau-runner.service");
}

const USAGE = `Runner Noyau ${RUNNER_VERSION}
  pair <url> <code> [--pin sha256//…] [--name nom]   relie cette machine à Noyau
  run                                                maintient le tunnel (lancé par le service)
  supervise                                          relance « run » sauf après une révocation (macOS, Windows)
  share tcp <id> <hôte:port> [--protocol http] [--label …] [--app …]   partage un service local (Ollama, Blender…)
  share mcp <id> [--label …] [--app …] -- <commande> [arguments…]
  unshare <id>                                       retire un partage
  auto-update [on|off]                               mises à jour automatiques signées (désactivées par défaut)
  list                                               montre ce qui est partagé
  install-service                                    démarre le runner avec la machine`;

function option(args, name) {
  const index = args.indexOf(name);
  if (index < 0) return null;
  const [, value] = args.splice(index, 2);
  return value ?? null;
}

export async function main(argv = process.argv.slice(2), { log = console.log, error = console.error } = {}) {
  const args = [...argv];
  const configPath = option(args, "--config") || defaultConfigPath();
  const command = args.shift();
  if (command === "pair") {
    const pin = option(args, "--pin");
    const name = option(args, "--name");
    const [url, code] = args;
    if (!url || !code) throw new Error("Usage : pair <url> <code>");
    const result = await pair({ url, code, pin, name, configPath });
    log(`Machine reliée à Noyau sous le nom « ${result.name} ».`);
    return 0;
  }
  const config = await readConfig(configPath);
  if (!config?.token) throw new Error("Cette machine n'est pas encore reliée : lance d'abord « pair ».");
  if (command === "run") {
    const runner = new Runner({ config, configPath, log: error });
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { runner.stop(); process.exit(0); });
    await runner.start();
    return 0;
  }
  if (command === "share") {
    const separator = args.indexOf("--");
    const tail = separator >= 0 ? args.splice(separator).slice(1) : [];
    const label = option(args, "--label");
    const app = option(args, "--app");
    const protocol = option(args, "--protocol");
    const [kind, id, target] = args;
    const resource = normalizeResource(kind === "mcp" ? { kind: "mcp-stdio", id, label, app, command: tail[0], args: tail.slice(1) } : { kind, id, label, app, target, protocol });
    if (!resource || resource.kind === "shell") throw new Error("Partage invalide : share tcp <id> <hôte:port> ou share mcp <id> -- <commande>.");
    config.resources = [...(config.resources || []).filter((item) => item.id !== resource.id), resource];
    await writeConfig(configPath, config);
    log(`« ${resource.label} » est partagé. Le runner en service l'annonce à Noyau dans quelques secondes.`);
    return 0;
  }
  if (command === "unshare") {
    config.resources = (config.resources || []).filter((item) => item.id !== args[0]);
    await writeConfig(configPath, config);
    log(`Partage « ${args[0]} » retiré.`);
    return 0;
  }
  if (command === "auto-update") {
    const wanted = args[0];
    if (wanted === "on" || wanted === "off") {
      config.autoUpdate = wanted === "on";
      await writeConfig(configPath, config);
    } else if (wanted) throw new Error("Usage : auto-update [on|off]");
    log(autoUpdateEnabled(config)
      ? "Mises à jour automatiques activées : seul un paquet signé par la clé de release de Noyau est installé."
      : "Mises à jour automatiques désactivées : réinstalle le runner depuis la page Runners pour le mettre à jour.");
    return 0;
  }
  if (command === "list") {
    log(`Noyau : ${config.url} — runner « ${config.name} » (jeton enregistré, jamais affiché)`);
    log(`Mises à jour automatiques : ${autoUpdateEnabled(config) ? "activées (paquets signés uniquement)" : "désactivées"}`);
    for (const item of config.resources || []) log(`  ${item.id}  ${item.kind}  ${item.target || item.command}  ${item.label || ""}`);
    if (!config.resources?.length) log("  Rien n'est partagé pour l'instant.");
    return 0;
  }
  if (command === "supervise") return supervise({ configPath });
  if (command === "install-service") {
    log(`Service installé : ${await installService({ configPath })}`);
    return 0;
  }
  log(USAGE);
  return command ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { if (code) process.exit(code); }, (failure) => { console.error(failure.message); process.exit(1); });
}
