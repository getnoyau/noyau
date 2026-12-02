// SPDX-License-Identifier: AGPL-3.0-only
// Connexion OAuth d'un serveur MCP depuis un autre appareil : le navigateur finit sur http://localhost:<port>/…,
// injoignable hors du PC. On colle cette adresse finale, Noyau l'appelle sur le PC pour le CLI qui l'attend.
// Garde-fous : hôte local seulement, port écouté par un processus de l'agent, code jamais stocké ni journalisé.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// The terminal wraps long URLs: inspect only the active bottom lines for a live https:// OAuth URL with a local redirect_uri, excluding Codex's own OpenAI login screen.
export function mcpSignInPending(pane) {
  const lines = String(pane || "").split("\n").map((line) => line.trim()).filter(Boolean).slice(-20);
  const text = lines.join("");
  if (!text || /auth\.openai\.com\/oauth|codex-tui/i.test(text)) return false;
  return /https:\/\/[^\s"'<>`]*redirect_uri=http(?:%3A%2F%2F|:\/\/)(?:localhost|127\.0\.0\.1|%5B%3A%3A1%5D)/i.test(text);
}

export function parseCallbackUrl(raw) {
  let url;
  try { url = new URL(String(raw || "").trim()); } catch { throw new Error("Adresse invalide : colle l'adresse complète affichée par le navigateur."); }
  if (url.protocol !== "http:" || !LOCAL_HOSTS.has(url.hostname)) throw new Error("Ce n'est pas une adresse de retour locale (http://localhost:…).");
  const port = Number(url.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Port de retour invalide.");
  if (url.username || url.password) throw new Error("Adresse invalide.");
  if (!url.searchParams.has("code") && !url.searchParams.has("error")) throw new Error("L'adresse ne contient pas de code de connexion.");
  return { url, port };
}

// /proc/net/tcp{,6} : ports en écoute (état 0A) dont la socket appartient à l'un des processus.
export function listeningPortsFromProc(tables, inodes) {
  const ports = new Set();
  for (const table of tables) {
    for (const line of String(table).split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 10 || fields[3] !== "0A" || !inodes.has(fields[9])) continue;
      ports.add(parseInt(fields[1].split(":").pop(), 16));
    }
  }
  return ports;
}

export async function listeningPorts(pids, { platformName = process.platform, proc = "/proc", run = execFileAsync } = {}) {
  if (!pids.length) return new Set();
  if (platformName === "linux") {
    const inodes = new Set();
    for (const pid of pids) {
      for (const fd of await fs.readdir(path.join(proc, String(pid), "fd")).catch(() => [])) {
        const target = await fs.readlink(path.join(proc, String(pid), "fd", fd)).catch(() => "");
        const match = target.match(/^socket:\[(\d+)\]$/);
        if (match) inodes.add(match[1]);
      }
    }
    if (!inodes.size) return new Set();
    const tables = await Promise.all(["tcp", "tcp6"].map((name) => fs.readFile(path.join(proc, String(pids[0]), "net", name), "utf8").catch(() => "")));
    return listeningPortsFromProc(tables, inodes);
  }
  if (platformName === "darwin") {
    const { stdout } = await run("lsof", ["-nP", "-a", "-p", pids.join(","), "-iTCP", "-sTCP:LISTEN", "-Fn"], { timeout: 10_000 }).catch((error) => ({ stdout: error.stdout || "" }));
    return new Set([...String(stdout).matchAll(/^n.*:(\d+)$/gm)].map((match) => Number(match[1])));
  }
  return new Set();
}

export async function finishMcpSignIn(raw, { pids, ports = listeningPorts, fetchImpl = fetch }) {
  const { url, port } = parseCallbackUrl(raw);
  if (!(await ports(pids)).has(port)) throw new Error("Aucune connexion en attente sur ce port pour cet agent : relance la connexion depuis l'agent, puis recolle l'adresse.");
  // Jamais de résolution DNS : boucle locale IPv4 puis IPv6, le CLI pouvant n'écouter que sur l'une.
  const hosts = url.hostname === "[::1]" ? ["[::1]"] : url.hostname === "127.0.0.1" ? ["127.0.0.1"] : ["127.0.0.1", "[::1]"];
  let response;
  for (const host of hosts) {
    const target = new URL(url.href);
    target.hostname = host;
    try { response = await fetchImpl(target.href, { redirect: "manual", signal: AbortSignal.timeout(15_000) }); break; } catch {}
  }
  if (!response) throw new Error("Le CLI n'a pas répondu sur ce port : la connexion a peut-être expiré.");
  await response.body?.cancel?.().catch?.(() => {});
  if (response.status >= 400) throw new Error(`Le CLI a refusé la connexion (HTTP ${response.status}) : relance-la depuis l'agent.`);
  return { ok: true };
}
