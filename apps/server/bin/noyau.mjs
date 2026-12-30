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
import platform, { openUrl, describe } from "../platform/index.js";
import { runDevices } from "../cli-devices.js";
import { resolveServerConfig, serverConfigFile } from "../server-config.js";
import { isMainScript } from "../../../scripts/main-script.mjs";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const HELP = `Usage: noyau <command> [options]

  install [options]          Install Noyau on this machine (npx noyau); accepts install.sh options
  start                      Run the server in the foreground
  screen-helper install|status|remove
                             macOS: the application that holds the screen permissions
  service install            Install and start the service (systemd --user, macOS LaunchAgent). What you added to its
                             file stays, and a copy is kept; --force replaces the whole file
  service uninstall          Stop and remove the service
  service restart            Restart the service
  service status             Show the service status
  status                     Show service status and whether the server responds
  open                       Open Noyau in the browser (--setup for the Getting Started guide)
  config                     Network settings: config set port 8080, config set https-port 8443,
                             config set host 0.0.0.0 (local network; default: 127.0.0.1), config set behind-proxy true, config set public-url <url>,
                             config set exposure <local|vpn|tunnel|proxy|direct>, config set tls-cert <file>,
                             config set remote-access-key true (accept the access key from the Internet; off by default)
  qr                         Show a QR code to open Noyau on a phone (local network, VPN, or public URL)
  expose [status]            Show the remote access mode and the command to run (docs/remote-access.md)
  expose check [url]         Check the public URL: certificate, cookies, proxy headers, and WebSocket
  easy-address [status]      Show whether https://noyau.local works on this computer
  easy-address enable        Open Noyau at https://noyau.local, without a port or a warning (Linux and macOS; --name noyau-2.local to choose the name)
  easy-address disable       Put this computer back as it was
  doctor                     Diagnose issues and show how to fix each one (--json)
  update                     Install the latest verified release and restart the service (--beta for prereleases,
                             --main to follow the main branch, --no-restart to skip restarting)
  uninstall                  Remove the service, command, and app; keep data unless --purge is used
  version                    Show the installed version
  backup …                   Back up and restore: noyau backup --help
  thread …                   Start and manage threads (agents): noyau thread --help
  connect [status|pair|…]     Manage the Noyau Connect tunnel (status, pairing, QR code, disconnect)
  devices [list]             Show the new devices waiting for an approval to sign in from the Internet
  devices approve <code>     Let in the device that shows this code (refuse <code> turns it down)
  workflow …                 Manage durable workflows: list, start, runs, resume, cancel, signal

Options: --port <n> (default: 4242), --https-port <n> (default: 4243), --host <address>, --data <directory>, --force, --setup, --json, --purge, --yes, --beta, --main
`;

export function parseArgs(argv) {
  const options = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (["--force", "--setup", "--help", "-h", "--json", "--purge", "--yes", "-y", "--print", "--no-restart", "--main", "--beta"].includes(arg)) options[arg.replace(/^-+/, "")] = true;
    else if (/^--(port|https-port|host|data|name|chosen)$/.test(arg)) options[arg.slice(2)] = argv[(index += 1)];
    else if (/^--(port|https-port|host|data|name|chosen)=/.test(arg)) options[arg.slice(2, arg.indexOf("="))] = arg.slice(arg.indexOf("=") + 1);
    else options._.push(arg);
  }
  return options;
}

const dataOf = (options) => (options.data ? path.resolve(options.data) : process.env.NOYAU_DATA_DIR || path.join(os.homedir(), ".noyau", "data"));
// Effective settings, in server precedence order: environment, <data>/server.json, defaults.
const configOf = (options) => {
  let file = {};
  try { file = JSON.parse(fs.readFileSync(serverConfigFile(dataOf(options)), "utf8")); } catch { /* no settings yet */ }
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

// First-run link: the fragment may contain a one-time code (data/setup-code), never the access key.
async function setupTarget(url, options) {
  // The entry port serves HTTP and HTTPS and may redirect HTTP to HTTPS.
  const profiles = (await fetchJson(`${url}/api/auth/profiles`)) || (await fetchJson(`${url.replace(/^http:/, "https:")}/api/auth/profiles`));
  if (!profiles?.setupNeeded) return { target: options.setup ? `${url}/?view=setup` : url, code: null };
  const oneTime = await readText(path.join(dataOf(options), "setup-code"));
  const code = oneTime || await readText(path.join(dataOf(options), "access-token"));
  return { target: oneTime ? `${url}/#setup-code=${encodeURIComponent(oneTime)}` : url, code };
}

async function phoneUrl(options) {
  const [{ lanAddresses }, exposure] = await Promise.all([import("../setup-status.js"), import("../exposure.js")]);
  const config = configOf(options);
  // Behind a proxy or tunnel, the phone can reach Noyau only through the public URL.
  if (config.publicUrl || config.behindProxy) return config.publicUrl || null;
  // In VPN mode, the VPN address (Tailscale 100.x, WireGuard) takes precedence over Wi-Fi.
  const [address] = [...(config.exposure === "vpn" ? exposure.vpnAddresses().map((item) => item.address) : []), ...lanAddresses()];
  if (!address) return null;
  const secure = config.tlsCert || fs.existsSync(path.join(dataOf(options), "tls", "server-cert.pem"));
  return secure ? exposure.phoneUrl({ config, lan: [address], securePort: config.httpsPort }) : `http://${address}:${portOf(options)}`;
}

function runInherit(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.once("error", (error) => { console.error(`noyau: ${error.message}`); resolve(1); });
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
  // With no command, `npx noyau` installs Noyau (the package is in the npx cache, not an installed copy).
  if (!argv.length && /[\\/]_npx[\\/]/.test(appDir)) argv = ["install"];
  if (argv[0] === "install") {
    if (process.platform === "win32") return runInherit("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(appDir, "scripts", "install.ps1")]);
    return runInherit("bash", [path.join(appDir, "scripts", "install.sh"), ...argv.slice(1)]);
  }
  if (argv[0] === "backup") {
    const { runBackupCommand } = await import("../cli-backup.js");
    const flags = parseArgs(argv.filter((arg) => arg === "--data" || argv[argv.indexOf(arg) - 1] === "--data" || arg.startsWith("--data=")));
    const rest = argv.slice(1).filter((arg, index, all) => arg !== "--data" && all[index - 1] !== "--data" && !arg.startsWith("--data="));
    return runBackupCommand({ args: rest, dataDir: dataOf(flags), serverRunning: async () => Boolean(await probe(portOf(flags))), log });
  }
  const options = parseArgs(argv);
  const [command, sub] = options._;
  if (!command || options.help || options.h) { log(HELP); return 0; }
  if (command === "version") { log(JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8")).version); return 0; }
  if (command === "start") {
    const { startBlockers } = await import("../cli-doctor.js");
    const blockers = await startBlockers();
    if (blockers.length) { for (const line of blockers) log(line); log("Then run the same command again. See docs/install.md for the full setup, including dependencies and the service."); return 1; }
    const { start } = await import("../start.js");
    // Use ~/.noyau/data like the other commands, not the app directory (the npx cache is cleared between versions).
    // The server's timers would keep the command running after a failed start.
    const info = await start({ port: options.port, host: options.host, dataDir: dataOf(options) }).catch((error) => { console.error(`noyau: ${error.message}`); process.exit(1); });
    log(`Noyau started: ${info.url}`);
    return null;
  }
  if (command === "config") {
    const { runConfig } = await import("../cli-config.js");
    return runConfig({ args: options._.slice(1), dataDir: dataOf(options), implementation: platform, probe, log, noRestart: options["no-restart"] });
  }
  if (command === "service") {
    const service = platform.service;
    if (sub === "install") {
      const { migrateListenHost, writeServerConfig, normalizeKey, variablesOf } = await import("../server-config.js");
      const { serviceDataDir, serviceVariables } = await import("../platform/service-install.js");
      // A reinstall stays on the data folder of the service, unless another one is asked for.
      const dataDir = options.data || process.env.NOYAU_DATA_DIR ? dataOf(options) : await serviceDataDir(service) || dataOf(options);
      await migrateListenHost(dataDir, { env: { ...process.env, ...await serviceVariables(service, dataDir) }, log });
      const changes = Object.fromEntries([["port", options.port], ["httpsPort", options["https-port"]], ["host", options.host]].filter(([, value]) => value !== undefined));
      if (Object.keys(changes).length) await writeServerConfig(dataDir, changes);
      // --chosen: the settings install.sh has just written to server.json, whose variables would win over them.
      const replaced = [...Object.keys(changes), ...(options.chosen || "").split(",").filter(Boolean).map(normalizeKey)].flatMap(variablesOf);
      const result = await service.install({ appDir, nodePath: process.execPath, dataDir, force: options.force, replaced });
      log(`Service ${result.kind} installed: ${result.file}`);
      if (result.kept?.length) log(`Kept from your service file: ${result.kept.join(", ")}. (--force replaces the whole file.)`);
      if (result.copy) log(`The file as it was: ${result.copy}`);
      if (result.oldDataDir) log(`The data folder was ${result.oldDataDir}; it is now ${dataDir}.`);
      if (result.linger === false) log("Tip: run 'sudo loginctl enable-linger $USER' to keep Noyau running after logout.");
      return 0;
    }
    // For install.sh: the data folder of the installed service, or nothing.
    if (sub === "data-dir") { const { serviceDataDir } = await import("../platform/service-install.js"); const folder = await serviceDataDir(service); if (folder) log(folder); return 0; }
    if (sub === "uninstall") { const result = await service.uninstall({ force: options.force }); log(result.removed ? `Service removed: ${result.file}` : "No service to remove."); return 0; }
    if (sub === "restart") {
      const restart = service.restartCommand?.();
      if (!restart) { log("No service on this system."); return 1; }
      return runInherit(restart[0], restart[1]);
    }
    if (sub === "status" || !sub) { const state = await service.status(); log(`${state.kind || "none"} : ${state.installed ? "installed" : "not installed"}, ${state.state}`); return state.active ? 0 : 3; }
    log(HELP); return 1;
  }
  if (command === "screen-helper") {
    if (process.platform !== "darwin") { log("The screen helper is for macOS only."); return 1; }
    const { runScreenHelper } = await import("../screen-control/drivers/macos/cli.js");
    return runScreenHelper({ action: sub, log });
  }
  if (command === "status") {
    const [state, url] = await Promise.all([platform.service.status().catch(() => null), probe(portOf(options))]);
    const info = describe();
    log(`System: ${info.platform}${info.wsl ? " (WSL2)" : ""}`);
    log(`Service: ${state ? `${state.kind || "none"}, ${state.installed ? "installed" : "not installed"}, ${state.state}` : "unknown"}`);
    log(`Server: ${url ? `responding at ${url}` : `nothing listening on port ${portOf(options)}`}`);
    return url ? 0 : 3;
  }
  if (command === "open") {
    const url = (await probe(portOf(options))) || `http://localhost:${portOf(options)}`;
    const { target, code } = await setupTarget(url, options);
    if (code) log(`Setup code (to create the administrator account): ${code}`);
    if (options.print || !(await openUrl(target).catch(() => false))) log(`Open ${target.replace(/#.*$/, "")} in your browser.`);
    else log(target.replace(/#.*$/, ""));
    return 0;
  }
  if (command === "qr") {
    const config = configOf(options);
    // Default install listens on loopback only: a LAN QR code would lead the phone nowhere.
    if (!config.publicUrl && !config.behindProxy && (config.exposure || "local") === "local" && /^(127\.|localhost$|::1$)/.test(String(config.host || "127.0.0.1"))) {
      log("Noyau only listens on this machine for now (127.0.0.1), so a phone cannot reach it yet.");
      log("To open it from your phone: in Noyau, Getting started → Phone, or run: noyau config set host 0.0.0.0 (same Wi-Fi), then noyau qr.");
      return 0;
    }
    const url = await phoneUrl(options);
    if (!url) { log("No local network address found. Connect this machine to the same network as your phone, or use Tailscale (Getting Started → Remote Access)."); return 1; }
    const { terminalQr } = await import("../terminal-qr.js");
    log(terminalQr(url));
    log(`\nScan with your phone camera${configOf(options).publicUrl ? "" : " (on the same Wi-Fi or VPN)"}: ${url}`);
    if (url.startsWith("https") && !configOf(options).publicUrl) log(`First time? Install the certificate at ${url}/noyau-ca.cer, then add Noyau to your home screen.`);
    return 0;
  }
  if (command === "expose") {
    const { runExpose } = await import("../cli-expose.js");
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
      log(options.json ? JSON.stringify(result, null, 2) : `Pairing code: ${result.code || result.pairing?.code || "—"} · ${result.pairUrl || ""}`);
      return 0;
    }
    if (sub === "unpair" || sub === "disconnect") {
      const result = await call("DELETE", "/api/noyau-home");
      log(options.json ? JSON.stringify(result, null, 2) : "Noyau Connect tunnel disconnected.");
      return 0;
    }
    if (sub === "enable" || sub === "disable") {
      const result = await call("POST", "/api/noyau-home/enabled", { enabled: sub === "enable" });
      log(options.json ? JSON.stringify(result, null, 2) : `Noyau Connect ${sub === "enable" ? "enabled" : "disabled"}.`);
      return 0;
    }
    if (sub === "qr") {
      const st = await call("GET", "/api/noyau-home");
      const target = st?.pairing?.pairUrl || st?.publicUrl || (await phoneUrl(options));
      if (!target) { log("No active Noyau Connect URL. Run 'noyau connect pair'."); return 1; }
      const { terminalQr } = await import("../terminal-qr.js");
      log(terminalQr(target));
      log(target);
      return 0;
    }
    const st = await call("GET", "/api/noyau-home");
    log(options.json ? JSON.stringify(st, null, 2) : `Noyau Connect: ${st?.connected ? "connected" : st?.enabled ? "enabled (offline)" : "disabled"}${st?.publicUrl ? ` · ${st.publicUrl}` : ""}`);
    return 0;
  }
  if (command === "devices") return runDevices({ args: options._.slice(1), port: portOf(options), token: await readText(path.join(dataOf(options), "access-token")), log, json: options.json });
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
      if (!name) { log("Usage: noyau workflow start <name> [json]"); return 1; }
      const input = options._[3] ? JSON.parse(options._[3]) : {};
      const result = await call("POST", `/api/workflows/${encodeURIComponent(name)}/start`, { input });
      log(options.json ? JSON.stringify(result, null, 2) : `Workflow started: ${result.run?.id || "—"} (${result.run?.status || ""})`);
      return 0;
    }
    if (sub === "resume" || sub === "cancel") {
      const id = options._[2];
      if (!id) { log(`Usage: noyau workflow ${sub} <runId>`); return 1; }
      const result = await call("POST", `/api/workflows/runs/${encodeURIComponent(id)}/${sub}`, {});
      log(options.json ? JSON.stringify(result, null, 2) : `Run ${id} → ${result.run?.status || sub}`);
      return 0;
    }
    if (sub === "signal") {
      const id = options._[2];
      const choice = options._[3] || "Valider";
      if (!id) { log("Usage: noyau workflow signal <runId> <choice>"); return 1; }
      const result = await call("POST", `/api/workflows/runs/${encodeURIComponent(id)}/signal`, { choice });
      log(options.json ? JSON.stringify(result, null, 2) : `Signal sent to ${id} → ${result.run?.status || ""}`);
      return 0;
    }
    const data = await call("GET", "/api/workflows");
    if (options.json) { log(JSON.stringify(data, null, 2)); return 0; }
    log(`Definitions (${(data.definitions || []).length}): ${(data.definitions || []).map((d) => d.name).join(", ") || "none"}`);
    for (const r of (data.runs || []).slice(0, 15)) log(`- ${r.id} · ${r.workflow} · ${r.status}`);
    return 0;
  }
  if (command === "easy-address") {
    const { easyAddressCommand } = await import("../easy-address/cli.js");
    return easyAddressCommand({ action: sub || "status", dataDir: dataOf(options), config: configOf(options), isWsl: platform.isWsl(), name: options.name, isAccepted: options.yes, isJson: options.json, confirm, log });
  }
  if (command === "doctor") {
    const { runDoctor, formatDoctor } = await import("../cli-doctor.js");
    const checks = await runDoctor({ appDir, dataDir: dataOf(options), port: portOf(options), probe, config: configOf(options) });
    log(options.json ? JSON.stringify(checks, null, 2) : formatDoctor(checks));
    return checks.some((check) => check.level === "error") ? 1 : 0;
  }
  if (command === "update") {
    const [{ update }, { versionProbe, UPDATE_STEPS }] = await Promise.all([import("../cli-maintenance.js"), import("../release-update.js")]);
    const labels = Object.fromEntries(UPDATE_STEPS);
    const config = configOf(options);
    const result = await update({
      appDir, dataDir: dataOf(options), implementation: platform, log, main: options.main, channel: options.beta ? "beta" : "stable",
      restart: !options["no-restart"], health: versionProbe({ port: portOf(options), host: config.host }),
      progress: (step, state, detail) => { if (state !== "running") log(`${state === "done" ? "ok" : state === "failed" ? "FAILED" : state} · ${labels[step] || (step === "rollback" ? "Rollback to the previous version" : step)}${detail ? ` : ${detail}` : ""}`); },
    });
    log(result.before === result.after ? `Noyau ${result.after} is up to date.` : `Noyau updated: ${result.before} → ${result.after}.`);
    if (result.backup) log(`Data backup: ${result.backup}`);
    if (result.before !== result.after && !result.restarted) log("Restart Noyau to use the new version ('noyau service restart' or 'noyau start').");
    return 0;
  }
  if (command === "uninstall") {
    const { uninstall } = await import("../cli-maintenance.js");
    if (!options.yes && !(await confirm(options.purge ? "Uninstall Noyau AND delete all its data?" : "Uninstall Noyau and keep its data?"))) { log("Canceled. Use --yes when running without an interactive terminal."); return 1; }
    const result = await uninstall({ appDir, implementation: platform, purge: options.purge, force: options.force, log, dataDir: dataOf(options) });
    log(result.removed.length ? `Removed: ${result.removed.join(", ")}` : "Nothing to remove.");
    return 0;
  }
  log(HELP);
  return 1;
}

if (isMainScript(import.meta.url)) {
  main().then((code) => { if (code !== null) process.exitCode = code; }, (error) => { console.error(`noyau: ${error.message}`); process.exitCode = 1; });
}
