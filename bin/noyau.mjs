#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Commande `noyau` : install, start, service, status, open, qr, expose, doctor, update, uninstall, thread.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import platform, { openUrl, describe } from "../server/platform/index.js";
import { resolveServerConfig, serverConfigFile } from "../server/server-config.js";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HELP = `Usage : noyau <commande> [options]

  install [options]          Installe Noyau sur cette machine (npx noyau) : options de install.sh
  start                      Lance le serveur au premier plan
  service install            Installe et démarre le service (systemd --user, LaunchAgent macOS)
  service uninstall          Arrête et retire le service
  service restart            Redémarre le service
  service status             État du service
  status                     Service + réponse du serveur
  open                       Ouvre Noyau dans le navigateur (guide Mise en route : --setup)
  config                     Réglages réseau : config set port 8080, config set https-port 8443,
                             config set host 0.0.0.0 (réseau local ; défaut 127.0.0.1), config set behind-proxy true, config set public-url <url>,
                             config set exposure <local|vpn|tunnel|proxy|direct>, config set tls-cert <fichier>
  qr                         QR code pour ouvrir Noyau sur le téléphone (réseau local, VPN ou URL publique)
  expose [status]            Mode d'accès extérieur et commande à lancer (docs/remote-access.md)
  expose check [url]         Vérifie l'accès depuis l'URL publique : certificat, cookies, en-têtes proxy, WebSocket
  doctor                     Diagnostic, avec la solution de chaque problème (--json)
  update                     Passe sur la dernière release vérifiée et relance le service (--beta : préversions,
                             --main : suit la branche principale, --no-restart)
  uninstall                  Retire service, commande et application ; garde les données (--purge : tout)
  version                    Version installée
  thread …                   Lance et pilote des fils (agents) : noyau thread --help
  connect [status|pair|…]    Tunnel distant Noyau Connect (état, appairage, QR, déconnexion)
  workflow …                 Workflows durables : list, start, runs, resume, cancel, signal

Options : --port <n> (défaut 4242), --https-port <n> (défaut 4243), --host <adresse>, --data <dossier>, --force, --setup, --json, --purge, --yes, --beta, --main
`;

export function parseArgs(argv) {
  const options = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (["--force", "--setup", "--help", "-h", "--json", "--purge", "--yes", "-y", "--print", "--no-restart", "--main", "--beta"].includes(arg)) options[arg.replace(/^-+/, "")] = true;
    else if (/^--(port|https-port|host|data)$/.test(arg)) options[arg.slice(2)] = argv[(index += 1)];
    else if (/^--(port|https-port|host|data)=/.test(arg)) options[arg.slice(2, arg.indexOf("="))] = arg.slice(arg.indexOf("=") + 1);
    else options._.push(arg);
  }
  return options;
}

const dataOf = (options) => (options.data ? path.resolve(options.data) : process.env.NOYAU_DATA_DIR || path.join(os.homedir(), ".noyau", "data"));
// Réglages effectifs (env > <data>/server.json > défauts), lus comme le serveur les lit.
const configOf = (options) => {
  let file = {};
  try { file = JSON.parse(fs.readFileSync(serverConfigFile(dataOf(options)), "utf8")); } catch { /* pas encore de réglages */ }
  return resolveServerConfig({ file });
};
const portOf = (options) => Number(options.port || configOf(options).port);
const readText = (file) => fs.promises.readFile(file, "utf8").then((text) => text.trim(), () => "");

function fetchJson(url) {
  const client = url.startsWith("https") ? https : http;
  return new Promise((resolve) => {
    const request = client.get(url.replace("localhost", "127.0.0.1"), { timeout: 3000, rejectUnauthorized: false }, (response) => {
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => { try { resolve(JSON.parse(body)); } catch { resolve(null); } });
    });
    request.on("error", () => resolve(null));
    request.on("timeout", () => { request.destroy(); resolve(null); });
  });
}

// Lien de premier lancement : un code à usage unique (data/setup-code) peut aller dans le fragment, jamais la clé d'accès.
async function setupTarget(url, options) {
  // Le port d'entrée sert HTTP et HTTPS ; en HTTP il peut rediriger vers HTTPS.
  const profiles = (await fetchJson(`${url}/api/auth/profiles`)) || (await fetchJson(`${url.replace(/^http:/, "https:")}/api/auth/profiles`));
  if (!profiles?.setupNeeded) return { target: options.setup ? `${url}/?view=setup` : url, code: null };
  const oneTime = await readText(path.join(dataOf(options), "setup-code"));
  const code = oneTime || await readText(path.join(dataOf(options), "access-token"));
  return { target: oneTime ? `${url}/#setup-code=${encodeURIComponent(oneTime)}` : url, code };
}

async function phoneUrl(options) {
  const [{ lanAddresses }, exposure] = await Promise.all([import("../server/setup-status.js"), import("../server/exposure.js")]);
  const config = configOf(options);
  // Derrière un proxy ou un tunnel, seule l'URL publique atteint Noyau depuis le téléphone.
  if (config.publicUrl || config.behindProxy) return config.publicUrl || null;
  // En mode VPN, l'adresse du VPN (Tailscale 100.x, WireGuard) passe avant le Wi-Fi.
  const [address] = [...(config.exposure === "vpn" ? exposure.vpnAddresses().map((item) => item.address) : []), ...lanAddresses()];
  if (!address) return null;
  const secure = config.tlsCert || fs.existsSync(path.join(dataOf(options), "tls", "server-cert.pem"));
  return secure ? exposure.phoneUrl({ config, lan: [address], securePort: config.httpsPort }) : `http://${address}:${portOf(options)}`;
}

function runInherit(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.once("error", (error) => { console.error(`noyau : ${error.message}`); resolve(1); });
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function confirm(question) {
  if (!process.stdin.isTTY) return false;
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} [o/N] `);
  rl.close();
  return /^(o|oui|y|yes)$/i.test(answer.trim());
}

function probe(port) {
  const attempt = (client, scheme) => new Promise((resolve) => {
    const request = client.get({ host: "127.0.0.1", port, path: "/api/auth/profiles", timeout: 3000, rejectUnauthorized: false }, (response) => { response.resume(); resolve(`${scheme}://localhost:${port}`); });
    request.on("error", () => resolve(null));
    request.on("timeout", () => { request.destroy(); resolve(null); });
  });
  return attempt(http, "http").then((url) => url || attempt(https, "https"));
}

export async function main(argv = process.argv.slice(2), { log = console.log } = {}) {
  if (argv[0] === "thread") {
    const { threadMain, createClient, defaultConnection, parseThreadArgs } = await import("./noyau-thread.mjs");
    const flags = parseThreadArgs(argv.slice(1));
    const api = flags.help || !flags._.length ? null : createClient(defaultConnection({ port: flags.port, dataDir: flags.data, appDir }));
    return threadMain(argv.slice(1), { api, log });
  }
  // `npx noyau` sans commande : installation (le paquet vient d'un cache npx, pas d'une installation).
  if (!argv.length && /[\\/]_npx[\\/]/.test(appDir)) argv = ["install"];
  if (argv[0] === "install") {
    if (process.platform === "win32") return runInherit("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(appDir, "scripts", "install.ps1")]);
    return runInherit("bash", [path.join(appDir, "scripts", "install.sh"), ...argv.slice(1)]);
  }
  const options = parseArgs(argv);
  const [command, sub] = options._;
  if (!command || options.help || options.h) { log(HELP); return 0; }
  if (command === "version") { log(JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8")).version); return 0; }
  if (command === "start") {
    const { startBlockers } = await import("../server/cli-doctor.js");
    const blockers = await startBlockers();
    if (blockers.length) { for (const line of blockers) log(line); log("Puis relance la même commande. Installation complète (dépendances, service) : voir docs/install.md."); return 1; }
    const { start } = await import("../server/start.js");
    // Données dans ~/.noyau/data comme les autres commandes, jamais dans l'application (cache npx effacé à chaque version).
    const info = await start({ port: options.port, host: options.host, dataDir: dataOf(options) });
    log(`Noyau démarré : ${info.url}`);
    return null;
  }
  if (command === "config") {
    const { runConfig } = await import("../server/cli-config.js");
    return runConfig({ args: options._.slice(1), dataDir: dataOf(options), appDir, implementation: platform, probe, log, noRestart: options["no-restart"] });
  }
  if (command === "service") {
    const service = platform.service;
    if (sub === "install") {
      const { migrateListenHost, writeServerConfig } = await import("../server/server-config.js");
      await migrateListenHost(dataOf(options), { log });
      const changes = Object.fromEntries([["port", options.port], ["httpsPort", options["https-port"]], ["host", options.host]].filter(([, value]) => value !== undefined));
      if (Object.keys(changes).length) await writeServerConfig(dataOf(options), changes);
      const result = await service.install({ appDir, nodePath: process.execPath, dataDir: dataOf(options), force: options.force });
      log(`Service ${result.kind} installé : ${result.file}`);
      if (result.linger === false) log("Astuce : « sudo loginctl enable-linger $USER » garde Noyau actif hors session.");
      return 0;
    }
    if (sub === "uninstall") { const result = await service.uninstall({ force: options.force }); log(result.removed ? `Service retiré : ${result.file}` : "Aucun service à retirer."); return 0; }
    if (sub === "restart") {
      const restart = service.restartCommand?.();
      if (!restart) { log("Aucun service sur ce système."); return 1; }
      return runInherit(restart[0], restart[1]);
    }
    if (sub === "status" || !sub) { const state = await service.status(); log(`${state.kind || "aucun"} : ${state.installed ? "installé" : "non installé"}, ${state.state}`); return state.active ? 0 : 3; }
    log(HELP); return 1;
  }
  if (command === "status") {
    const [state, url] = await Promise.all([platform.service.status().catch(() => null), probe(portOf(options))]);
    const info = describe();
    log(`Système : ${info.platform}${info.wsl ? " (WSL2)" : ""}`);
    log(`Service : ${state ? `${state.kind || "aucun"}, ${state.installed ? "installé" : "non installé"}, ${state.state}` : "inconnu"}`);
    log(`Serveur : ${url ? `répond sur ${url}` : `rien sur le port ${portOf(options)}`}`);
    return url ? 0 : 3;
  }
  if (command === "open") {
    const url = (await probe(portOf(options))) || `http://localhost:${portOf(options)}`;
    const { target, code } = await setupTarget(url, options);
    if (code) log(`Code d'installation (création du compte administrateur) : ${code}`);
    if (options.print || !(await openUrl(target).catch(() => false))) log(`Ouvre ${target.replace(/#.*$/, "")} dans ton navigateur.`);
    else log(target.replace(/#.*$/, ""));
    return 0;
  }
  if (command === "qr") {
    const url = await phoneUrl(options);
    if (!url) { log("Aucune adresse réseau local : connecte cette machine au même réseau que le téléphone, ou utilise Tailscale (Mise en route → Accès à distance)."); return 1; }
    const { terminalQr } = await import("../server/terminal-qr.js");
    log(terminalQr(url));
    log(`\nScanne avec l'appareil photo du téléphone${configOf(options).publicUrl ? "" : " (même Wi-Fi ou même VPN)"} : ${url}`);
    if (url.startsWith("https") && !configOf(options).publicUrl) log(`Première fois : installe le certificat ${url}/noyau-ca.cer, puis ajoute Noyau à l'écran d'accueil.`);
    return 0;
  }
  if (command === "expose") {
    const { runExpose } = await import("../server/cli-expose.js");
    return runExpose({ args: options._.slice(1), dataDir: dataOf(options), log, json: options.json });
  }
  if (command === "connect") {
    const sub = options._[1] || "status";
    const base = (await probe(portOf(options))) || `http://127.0.0.1:${portOf(options)}`;
    const token = await readText(path.join(dataOf(options), "access-token"));
    const call = async (method, p, body) => {
      const headers = { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) };
      const res = await fetch(`${base}${p}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
      return res.json().catch(() => ({}));
    };
    if (sub === "pair") {
      const result = await call("POST", "/api/noyau-home/pair", { name: options._[2] || os.hostname() });
      log(options.json ? JSON.stringify(result, null, 2) : `Code d'appairage : ${result.code || result.pairing?.code || "—"} · ${result.pairUrl || ""}`);
      return 0;
    }
    if (sub === "unpair" || sub === "disconnect") {
      const result = await call("DELETE", "/api/noyau-home");
      log(options.json ? JSON.stringify(result, null, 2) : "Tunnel Noyau Connect déconnecté.");
      return 0;
    }
    if (sub === "enable" || sub === "disable") {
      const result = await call("POST", "/api/noyau-home/enabled", { enabled: sub === "enable" });
      log(options.json ? JSON.stringify(result, null, 2) : `Noyau Connect ${sub === "enable" ? "activé" : "désactivé"}.`);
      return 0;
    }
    if (sub === "qr") {
      const st = await call("GET", "/api/noyau-home");
      const target = st?.pairing?.pairUrl || st?.publicUrl || (await phoneUrl(options));
      if (!target) { log("Aucune URL Noyau Connect active. Lancez « noyau connect pair »."); return 1; }
      const { terminalQr } = await import("../server/terminal-qr.js");
      log(terminalQr(target));
      log(target);
      return 0;
    }
    const st = await call("GET", "/api/noyau-home");
    log(options.json ? JSON.stringify(st, null, 2) : `Noyau Connect : ${st?.connected ? "connecté" : st?.enabled ? "activé (hors ligne)" : "désactivé"}${st?.publicUrl ? ` · ${st.publicUrl}` : ""}`);
    return 0;
  }
  if (command === "workflow") {
    const sub = options._[1] || "list";
    const base = (await probe(portOf(options))) || `http://127.0.0.1:${portOf(options)}`;
    const token = await readText(path.join(dataOf(options), "access-token"));
    const call = async (method, p, body) => {
      const headers = { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) };
      const res = await fetch(`${base}${p}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
      return res.json().catch(() => ({}));
    };
    if (sub === "start") {
      const name = options._[2];
      if (!name) { log("Usage : noyau workflow start <nom> [json]"); return 1; }
      const input = options._[3] ? JSON.parse(options._[3]) : {};
      const result = await call("POST", `/api/workflows/${encodeURIComponent(name)}/start`, { input });
      log(options.json ? JSON.stringify(result, null, 2) : `Workflow lancé : ${result.run?.id || "—"} (${result.run?.status || ""})`);
      return 0;
    }
    if (sub === "resume" || sub === "cancel") {
      const id = options._[2];
      if (!id) { log(`Usage : noyau workflow ${sub} <runId>`); return 1; }
      const result = await call("POST", `/api/workflows/runs/${encodeURIComponent(id)}/${sub}`, {});
      log(options.json ? JSON.stringify(result, null, 2) : `Run ${id} → ${result.run?.status || sub}`);
      return 0;
    }
    if (sub === "signal") {
      const id = options._[2];
      const choice = options._[3] || "Valider";
      if (!id) { log("Usage : noyau workflow signal <runId> <choix>"); return 1; }
      const result = await call("POST", `/api/workflows/runs/${encodeURIComponent(id)}/signal`, { choice });
      log(options.json ? JSON.stringify(result, null, 2) : `Signal envoyé à ${id} → ${result.run?.status || ""}`);
      return 0;
    }
    const data = await call("GET", "/api/workflows");
    if (options.json) { log(JSON.stringify(data, null, 2)); return 0; }
    log(`Définitions (${(data.definitions || []).length}) : ${(data.definitions || []).map((d) => d.name).join(", ") || "aucune"}`);
    for (const r of (data.runs || []).slice(0, 15)) log(`- ${r.id} · ${r.workflow} · ${r.status}`);
    return 0;
  }
  if (command === "doctor") {
    const { runDoctor, formatDoctor } = await import("../server/cli-doctor.js");
    const checks = await runDoctor({ appDir, dataDir: dataOf(options), port: portOf(options), probe, config: configOf(options) });
    log(options.json ? JSON.stringify(checks, null, 2) : formatDoctor(checks));
    return checks.some((check) => check.level === "error") ? 1 : 0;
  }
  if (command === "update") {
    const [{ update }, { versionProbe, UPDATE_STEPS }] = await Promise.all([import("../server/cli-maintenance.js"), import("../server/release-update.js")]);
    const labels = Object.fromEntries(UPDATE_STEPS);
    const config = configOf(options);
    const result = await update({
      appDir, dataDir: dataOf(options), implementation: platform, log, main: options.main, channel: options.beta ? "beta" : "stable",
      restart: !options["no-restart"], health: versionProbe({ port: portOf(options), host: config.host }),
      progress: (step, state, detail) => { if (state !== "running") log(`${state === "done" ? "ok" : state === "failed" ? "ÉCHEC" : state} · ${labels[step] || (step === "rollback" ? "Retour à la version précédente" : step)}${detail ? ` : ${detail}` : ""}`); },
    });
    log(result.before === result.after ? `Noyau ${result.after} est à jour.` : `Noyau mis à jour : ${result.before} → ${result.after}.`);
    if (result.backup) log(`Sauvegarde des données : ${result.backup}`);
    if (result.before !== result.after && !result.restarted) log("Relance Noyau pour utiliser la nouvelle version (« noyau service restart » ou « noyau start »).");
    return 0;
  }
  if (command === "uninstall") {
    const { uninstall } = await import("../server/cli-maintenance.js");
    if (!options.yes && !(await confirm(options.purge ? "Désinstaller Noyau ET supprimer toutes ses données ?" : "Désinstaller Noyau (les données sont conservées) ?"))) { log("Annulé. Sans terminal interactif, ajoute --yes."); return 1; }
    const result = await uninstall({ appDir, implementation: platform, purge: options.purge, force: options.force, log });
    log(result.removed.length ? `Retiré : ${result.removed.join(", ")}` : "Rien à retirer.");
    return 0;
  }
  log(HELP);
  return 1;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { if (code !== null) process.exitCode = code; }, (error) => { console.error(`noyau : ${error.message}`); process.exitCode = 1; });
}
