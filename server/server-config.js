// SPDX-License-Identifier: AGPL-3.0-only
// Réglages réseau de l'instance (<data>/server.json) : ports, adresse d'écoute, mode reverse proxy.
// Priorité : variables d'environnement > server.json > valeurs par défaut.
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { parseHostList } from "./host-guard.js";

export const SERVER_DEFAULTS = Object.freeze({ port: 4242, httpsPort: 4243, host: "127.0.0.1", behindProxy: false, publicUrl: "", trustProxy: "loopback", exposure: "local", tlsCert: "", tlsKey: "", allowedHosts: [] });
export const SERVER_KEYS = Object.keys(SERVER_DEFAULTS);
const ENV = { port: "PORT", httpsPort: "NOYAU_HTTPS_PORT", host: "HOST", behindProxy: "NOYAU_BEHIND_PROXY", publicUrl: "NOYAU_PUBLIC_URL", trustProxy: "NOYAU_TRUST_PROXY", exposure: "NOYAU_EXPOSURE", allowedHosts: "NOYAU_ALLOWED_HOSTS", tlsCert: "NOYAU_TLS_CERT_FILE", tlsKey: "NOYAU_TLS_KEY_FILE" };
const EXPOSURES = ["local", "vpn", "tunnel", "proxy", "direct"];
const KEY_LIST = "port, https-port, host, behind-proxy, public-url, trust-proxy, exposure, tls-cert, tls-key, allowed-hosts";
// Noms acceptés par l'installeur et docker-compose en plus des noms historiques.
const ENV_ALIASES = { port: ["NOYAU_PORT"], host: ["NOYAU_HOST"] };
// NOYAU_HOST avant HOST : openSUSE (/etc/profile) et tcsh exportent HOST=<nom de la machine>, qui n'est pas une adresse choisie.
const ENV_ORDER = { host: ["NOYAU_HOST", "HOST"] };
const isMachineName = (value, hostname) => { const name = String(hostname || "").toLowerCase(), wanted = String(value).toLowerCase(); return Boolean(name) && (wanted === name || wanted === name.split(".")[0]); };

export const serverConfigFile = (dataDir) => path.join(dataDir, "server.json");
export const LAN_HOST = "0.0.0.0";
// Before 0.288 the default was 0.0.0.0: these files prove an instance already ran with it, so its devices keep reaching it.
const USED_INSTALL_MARKERS = ["instance-id", "profiles.json", "login-sessions.json", "tls"];
const migrationFile = (dataDir) => path.join(dataDir, "listen-host-migration.json");

const isLoopback = (host) => /^(127\.|localhost$|::1$)/i.test(String(host));
export const listensOnLan = (host) => !isLoopback(host);

/**
 * Pins the former 0.0.0.0 default in server.json for an install that already ran, so the new loopback default
 * never cuts off paired phones, LAN or VPN access. Fresh installs, proxied setups and explicit hosts are left alone.
 * Returns true when it wrote server.json.
 */
export async function migrateListenHost(dataDir, { env = process.env, hostname = os.hostname(), log = () => {} } = {}) {
  const file = await readServerConfig(dataDir);
  if (file.host !== undefined || file.behindProxy) return false;
  if (resolveServerConfig({ file, env, hostname }).source.host !== "default") return false;
  const used = await Promise.all(USED_INSTALL_MARKERS.map((name) => fs.access(path.join(dataDir, name)).then(() => true, () => false)));
  if (!used.some(Boolean)) return false;
  await writeServerConfig(dataDir, { host: LAN_HOST });
  await fs.writeFile(migrationFile(dataDir), `${JSON.stringify({ host: LAN_HOST, reason: "former default", at: new Date().toISOString() })}\n`, { mode: 0o600 });
  log(`Adresse d'écoute : ${LAN_HOST} conservée pour cette installation existante (server.json). Pour n'écouter que cette machine : noyau config set host 127.0.0.1`);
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

/** Valide une valeur ; lève une erreur lisible. Les clés acceptent aussi la forme « https-port ». */
export function parseServerValue(key, value) {
  const name = normalizeKey(key);
  if (name === "port" || name === "httpsPort") {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > 65535) throw new Error(`${key} : un port est un entier entre 1 et 65535.`);
    return number;
  }
  if (name === "host") {
    const text = String(value).trim();
    if (!text || net.isIP(text) === 0 && !/^(localhost|[a-zA-Z0-9.-]+)$/.test(text)) throw new Error(`${key} : adresse invalide (ex. 0.0.0.0 pour le réseau local, 127.0.0.1 pour cette machine seulement).`);
    return text;
  }
  if (name === "behindProxy") return truthy(value);
  if (name === "publicUrl") {
    const text = String(value || "").trim().replace(/\/+$/, "");
    if (!text) return "";
    let url;
    try { url = new URL(text); } catch { throw new Error(`${key} : URL invalide (ex. https://noyau.example.com).`); }
    if (!/^https?:$/.test(url.protocol)) throw new Error(`${key} : l'URL publique commence par https:// ou http://.`);
    return url.origin + url.pathname.replace(/\/+$/, "");
  }
  if (name === "trustProxy") {
    const text = String(value || "").trim();
    if (!/^[a-zA-Z0-9.:/, -]+$/.test(text)) throw new Error(`${key} : liste d'adresses invalide (ex. loopback, 10.0.0.0/8).`);
    return text;
  }
  if (name === "exposure") {
    const text = String(value || "").trim().toLowerCase();
    if (!EXPOSURES.includes(text)) throw new Error(`${key} : mode inconnu (possibles : ${EXPOSURES.join(", ")}).`);
    return text;
  }
  if (name === "tlsCert" || name === "tlsKey") {
    const text = String(value || "").trim().replace(/^~(?=\/|$)/, os.homedir());
    if (!text) return "";
    if (!path.isAbsolute(text)) throw new Error(`${key} : chemin absolu attendu (ex. /etc/noyau/fullchain.pem).`);
    return path.normalize(text);
  }
  if (name === "allowedHosts") return parseHostList(value);
  throw new Error(`Réglage inconnu : ${key} (possibles : ${KEY_LIST}).`);
}

export function normalizeKey(key) {
  const camel = String(key).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
  if (!SERVER_KEYS.includes(camel)) throw new Error(`Réglage inconnu : ${key} (possibles : ${KEY_LIST}).`);
  return camel;
}

export async function readServerConfig(dataDir) {
  const raw = JSON.parse(await fs.readFile(serverConfigFile(dataDir), "utf8").catch(() => "{}") || "{}");
  const config = {};
  for (const key of SERVER_KEYS) if (raw[key] !== undefined) { try { config[key] = parseServerValue(key, raw[key]); } catch { /* valeur invalide ignorée */ } }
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
  await fs.mkdir(dataDir, { recursive: true });
  const file = serverConfigFile(dataDir);
  await fs.writeFile(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(`${file}.tmp`, file);
  return next;
}

/** Réglages effectifs, avec pour chaque clé sa source (env, file, default). */
export function resolveServerConfig({ file = {}, env = process.env, hostname = os.hostname() } = {}) {
  const config = {}, source = {};
  for (const key of SERVER_KEYS) {
    const envName = (ENV_ORDER[key] || [ENV[key], ...(ENV_ALIASES[key] || [])]).find((name) => env[name] !== undefined && env[name] !== "" && !(name === "HOST" && isMachineName(env[name], hostname)));
    if (envName) {
      try { config[key] = parseServerValue(key, env[envName]); source[key] = `env:${envName}`; continue; } catch { /* repli sur le fichier */ }
    }
    if (file[key] !== undefined) { config[key] = file[key]; source[key] = "file"; }
    else { config[key] = SERVER_DEFAULTS[key]; source[key] = "default"; }
  }
  // Derrière un proxy, écoute par défaut sur la machine seule : le proxy est le seul point d'entrée.
  if (config.behindProxy && source.host === "default") config.host = "127.0.0.1";
  // Ancienne config (behindProxy sans mode) : on la présente comme un reverse proxy.
  if (config.behindProxy && source.exposure === "default") config.exposure = "proxy";
  return { ...config, source };
}

/** Vrai si le port est libre sur cette adresse. */
export function portFree(port, host = "0.0.0.0") {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });
}

/** Premier port libre à partir de `from`, en sautant ceux déjà réservés. */
export async function suggestPort(from, { host = "0.0.0.0", skip = [], isFree = portFree, tries = 50 } = {}) {
  for (let candidate = from; candidate < from + tries && candidate <= 65535; candidate += 1) {
    if (!skip.includes(candidate) && await isFree(candidate, host)) return candidate;
  }
  return null;
}
