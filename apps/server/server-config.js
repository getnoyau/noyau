// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The instance's settings (<data>/server.json): ports, listen address, reverse proxy mode, test machine, agents' memory limit.
// Priority: environment variables > server.json > defaults.
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { memoryLimitMb } from "./agent-slice.js";
import { parseHostList } from "./host-guard.js";
import { writeJsonAtomic } from "./json-file.js";

const SERVER_DEFAULTS = Object.freeze({ port: 4242, httpsPort: 4243, host: "127.0.0.1", behindProxy: false, publicUrl: "", trustProxy: "loopback", exposure: "local", tlsCert: "", tlsKey: "", allowedHosts: [], testMachine: "", agentMemoryLimit: "", remoteAccessKey: false });
export const SERVER_KEYS = Object.keys(SERVER_DEFAULTS);
// Changed only by someone on the computer (the noyau command, server.json, the environment), never over HTTP.
export const LOCAL_ONLY_KEYS = new Set(["remoteAccessKey"]);
const ENV = { port: "PORT", httpsPort: "NOYAU_HTTPS_PORT", host: "HOST", behindProxy: "NOYAU_BEHIND_PROXY", publicUrl: "NOYAU_PUBLIC_URL", trustProxy: "NOYAU_TRUST_PROXY", exposure: "NOYAU_EXPOSURE", allowedHosts: "NOYAU_ALLOWED_HOSTS", tlsCert: "NOYAU_TLS_CERT_FILE", tlsKey: "NOYAU_TLS_KEY_FILE", testMachine: "NOYAU_TEST_MACHINE", agentMemoryLimit: "NOYAU_AGENT_MEMORY_LIMIT", remoteAccessKey: "NOYAU_REMOTE_ACCESS_KEY" };
const TEST_MACHINE_MAX_CHARS = 200;
// Below this a single agent would already crawl.
const MIN_AGENT_MEMORY_MB = 2048;
const EXPOSURES = ["local", "vpn", "tunnel", "proxy", "direct"];
const KEY_LIST = "port, https-port, host, behind-proxy, public-url, trust-proxy, exposure, tls-cert, tls-key, allowed-hosts, test-machine, agent-memory-limit, remote-access-key";
// Names accepted by the installer and docker-compose besides the historical names.
const ENV_ALIASES = { port: ["NOYAU_PORT"], host: ["NOYAU_HOST"] };
// NOYAU_HOST before HOST: openSUSE (/etc/profile) and tcsh export HOST=<machine name>, which is not a chosen address.
const ENV_ORDER = { host: ["NOYAU_HOST", "HOST"] };
const isMachineName = (value, hostname) => { const name = String(hostname || "").toLowerCase(), wanted = String(value).toLowerCase(); return Boolean(name) && (wanted === name || wanted === name.split(".")[0]); };

/** The environment variables that win over this setting. */
export const variablesOf = (key) => [ENV[key], ...(ENV_ALIASES[key] || [])];

export const serverConfigFile = (dataDir) => path.join(dataDir, "server.json");
export const LAN_HOST = "0.0.0.0";
// Before 0.288 the default was 0.0.0.0: these files prove an instance already ran with it, so its devices keep reaching it.
const USED_INSTALL_MARKERS = ["instance-id", "profiles.json", "login-sessions.json", "tls"];
// Written by the first start of a new install, which creates the files above: its next starts must not be taken for a former default.
const freshInstallFile = (dataDir) => path.join(dataDir, "listen-host-fresh-install.json");
const migrationFile = (dataDir) => path.join(dataDir, "listen-host-migration.json");

const isLoopback = (host) => /^(127\.|localhost$|::1$)/i.test(String(host));
export const listensOnLan = (host) => !isLoopback(host);

/**
 * Pins the former 0.0.0.0 default in server.json for an install that already ran, so the new loopback default
 * never cuts off paired phones, LAN or VPN access. Fresh installs, proxied setups and explicit hosts are left alone.
 * Returns true when it wrote server.json.
 */
/**
 * @param {string} dataDir
 * @param {{ env?: NodeJS.ProcessEnv, hostname?: string, log?: (message: string) => void }} [options]
 */
export async function migrateListenHost(dataDir, { env = process.env, hostname = os.hostname(), log = () => {} } = {}) {
  const exists = (target) => fs.access(target).then(() => true, () => false);
  if (await exists(freshInstallFile(dataDir))) return false;
  const used = await Promise.all(USED_INSTALL_MARKERS.map((name) => exists(path.join(dataDir, name))));
  if (!used.some(Boolean)) {
    await writeJsonAtomic(freshInstallFile(dataDir), { host: SERVER_DEFAULTS.host, at: new Date().toISOString() });
    return false;
  }
  const file = await readServerConfig(dataDir);
  if (file.host !== undefined || file.behindProxy) return false;
  if (resolveServerConfig({ file, env, hostname }).source.host !== "default") return false;
  await writeServerConfig(dataDir, { host: LAN_HOST });
  await fs.writeFile(migrationFile(dataDir), `${JSON.stringify({ host: LAN_HOST, reason: "former default", at: new Date().toISOString() })}\n`, { mode: 0o600 });
  log(`Listen address: keeping ${LAN_HOST} for this existing installation (server.json). To listen only on this machine: noyau config set host 127.0.0.1`);
  return true;
}

/** True while server.json still holds the host written by migrateListenHost, not one chosen by the admin. */
export async function hostFromMigration(dataDir) {
  const [file, marker] = await Promise.all([readServerConfig(dataDir), fs.readFile(migrationFile(dataDir), "utf8").then(JSON.parse, () => null)]);
  return Boolean(marker) && file.host === marker.host;
}

export async function forgetHostMigration(dataDir) {
  await fs.rm(migrationFile(dataDir), { force: true });
}

const truthy = (value) => value === true || /^(1|true|yes|oui|on)$/i.test(String(value));

const invalidSetting = (message) => Object.assign(new Error(message), { code: "INVALID_SERVER_SETTING" });

/** Validates a value; throws a readable error. Keys also accept the "https-port" form. */
export function parseServerValue(key, value) {
  const name = normalizeKey(key);
  if (name === "port" || name === "httpsPort") {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > 65535) throw invalidSetting(`${key}: port must be an integer between 1 and 65535.`);
    return number;
  }
  if (name === "host") {
    const text = String(value).trim();
    if (!text || net.isIP(text) === 0 && !/^(localhost|[a-zA-Z0-9.-]+)$/.test(text)) throw invalidSetting(`${key}: invalid address (e.g. 0.0.0.0 for the local network or 127.0.0.1 for this machine only).`);
    return text;
  }
  if (name === "behindProxy" || name === "remoteAccessKey") return truthy(value);
  if (name === "publicUrl") {
    const text = String(value || "").trim().replace(/\/+$/, "");
    if (!text) return "";
    let url;
    try { url = new URL(text); } catch { throw invalidSetting(`${key}: invalid URL (e.g. https://noyau.example.com).`); }
    if (!/^https?:$/.test(url.protocol)) throw invalidSetting(`${key}: the public URL must start with https:// or http://.`);
    return url.origin + url.pathname.replace(/\/+$/, "");
  }
  if (name === "trustProxy") {
    const text = String(value || "").trim();
    if (!/^[a-zA-Z0-9.:/, -]+$/.test(text)) throw invalidSetting(`${key}: invalid address list (e.g. loopback, 10.0.0.0/8).`);
    return text;
  }
  if (name === "exposure") {
    const text = String(value || "").trim().toLowerCase();
    if (!EXPOSURES.includes(text)) throw invalidSetting(`${key}: unknown mode (valid modes: ${EXPOSURES.join(", ")}).`);
    return text;
  }
  if (name === "tlsCert" || name === "tlsKey") {
    const text = String(value || "").trim().replace(/^~(?=\/|$)/, os.homedir());
    if (!text) return "";
    if (!path.isAbsolute(text)) throw invalidSetting(`${key}: an absolute path is required (e.g. /etc/noyau/fullchain.pem).`);
    return path.normalize(text);
  }
  if (name === "allowedHosts") return parseHostList(value);
  // Free text shown to the agents: a machine name, or how to reach it.
  if (name === "testMachine") return String(value || "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, TEST_MACHINE_MAX_CHARS);
  if (name === "agentMemoryLimit") {
    const text = String(value || "").trim().toUpperCase();
    if (!text) return "";
    const limitMb = memoryLimitMb(text);
    if (!limitMb || limitMb < MIN_AGENT_MEMORY_MB) throw invalidSetting(`${key}: a share of this machine's memory or a size of at least 2G is required (e.g. 50% or 8G).`);
    return text;
  }
  throw invalidSetting(`Unknown setting: ${key} (valid settings: ${KEY_LIST}).`);
}

export function normalizeKey(key) {
  const camel = String(key).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
  if (!SERVER_KEYS.includes(camel)) throw invalidSetting(`Unknown setting: ${key} (valid settings: ${KEY_LIST}).`);
  return camel;
}

export async function readServerConfig(dataDir) {
  const raw = JSON.parse(await fs.readFile(serverConfigFile(dataDir), "utf8").catch(() => "{}") || "{}");
  const config = {};
  for (const key of SERVER_KEYS) if (raw[key] !== undefined) { try { config[key] = parseServerValue(key, raw[key]); } catch { /* invalid value ignored */ } }
  return config;
}

export async function writeServerConfig(dataDir, changes) {
  const current = await readServerConfig(dataDir);
  const next = { ...current };
  for (const [key, value] of Object.entries(changes)) {
    const name = normalizeKey(key);
    if (value === null || value === undefined || value === "") delete next[name];
    else next[name] = parseServerValue(name, value);
  }
  await writeJsonAtomic(serverConfigFile(dataDir), next);
  return next;
}

/** Effective settings, with each key's source (env, file, default). */
export function resolveServerConfig({ file = {}, env = process.env, hostname = os.hostname() } = {}) {
  const config = {}, source = {};
  for (const key of SERVER_KEYS) {
    const envName = (ENV_ORDER[key] || [ENV[key], ...(ENV_ALIASES[key] || [])]).find((name) => env[name] !== undefined && env[name] !== "" && !(name === "HOST" && isMachineName(env[name], hostname)));
    if (envName) {
      try { config[key] = parseServerValue(key, env[envName]); source[key] = `env:${envName}`; continue; } catch { /* fall back to the file */ }
    }
    if (file[key] !== undefined) { config[key] = file[key]; source[key] = "file"; }
    else { config[key] = SERVER_DEFAULTS[key]; source[key] = "default"; }
  }
  // Behind a proxy, listens on the machine only by default: the proxy is the only entry point.
  if (config.behindProxy && source.host === "default") config.host = "127.0.0.1";
  // Show legacy configurations with behindProxy but no mode as a reverse proxy.
  if (config.behindProxy && source.exposure === "default") config.exposure = "proxy";
  return { ...config, source };
}

/** True if the port is free on this address. */
export function portFree(port, host = "0.0.0.0") {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });
}

/** First free port from `from`, skipping those already reserved. */
export async function suggestPort(from, { host = "0.0.0.0", skip = [], isFree = portFree, tries = 50 } = {}) {
  for (let candidate = from; candidate < from + tries && candidate <= 65535; candidate += 1) {
    if (!skip.includes(candidate) && await isFree(candidate, host)) return candidate;
  }
  return null;
}
