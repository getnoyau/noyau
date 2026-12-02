// SPDX-License-Identifier: AGPL-3.0-only
// Accès depuis l'extérieur : 4 modes (local, VPN, tunnel, exposition directe), URL du téléphone,
// avertissements de sécurité et vérification réelle depuis l'URL publique (certificat, cookie Secure, en-têtes proxy, WebSocket).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import WebSocket from "ws";
import { EXPOSED_MODES, PROBE_PATH, PROBE_SOCKET_PATH, PROBE_COOKIE } from "./exposure-logic.js";

export * from "./exposure-logic.js";

/** Identifiant public de l'instance (pas un secret) : prouve que l'URL testée mène bien à ce Noyau. */
export async function ensureInstanceId(dataDir) {
  const file = path.join(dataDir, "instance-id");
  const existing = (await fs.readFile(file, "utf8").catch(() => "")).trim();
  if (/^[0-9a-f]{32}$/.test(existing)) return existing;
  const id = crypto.randomBytes(16).toString("hex");
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(file, `${id}\n`, { mode: 0o644 });
  return id;
}

// Interface names of common VPNs on Linux, macOS and Windows; utun/tun/tap/ppp cover the rest (OpenVPN, IPsec, commercial clients).
const VPN_INTERFACES = [
  [/^tailscale|^Tailscale/, "tailscale"],
  [/^wg|wireguard|^nordlynx|^proton|^mullvad|^wt-?mullvad/i, "wireguard"],
  [/^zt|zerotier/i, "zerotier"],
  [/^wt\d|netbird/i, "netbird"],
  [/^nebula/i, "nebula"],
  [/^(tun|tap)\d|openvpn|tap-windows/i, "openvpn"],
  [/^(utun|ppp|ipsec|gpd|cscotun|vpn)/i, "vpn"],
];
const NOT_VPN = /^(lo|docker|br-|veth|virbr|vmnet|vboxnet|cni|flannel|cali)/i;
// 100.64.0.0/10 (CGNAT): the range Tailscale, Headscale and NetBird hand out, whatever the interface is called.
const overlayAddress = (address) => { const [a, b] = address.split(".").map(Number); return a === 100 && b >= 64 && b <= 127; };

/** VPN addresses of this machine, whatever the VPN: known interface names, then any CGNAT overlay address. */
export function vpnAddresses(interfaces = os.networkInterfaces()) {
  return Object.entries(interfaces).flatMap(([name, list]) => {
    if (NOT_VPN.test(name)) return [];
    const kind = VPN_INTERFACES.find(([pattern]) => pattern.test(name))?.[1];
    return (list || []).filter((item) => item.family === "IPv4" && !item.internal && (kind || overlayAddress(item.address)))
      .map((item) => ({ name, address: item.address, kind: kind || "vpn" }));
  });
}

/** `tailscale serve status --json` : URL HTTPS du tailnet si elle relaie vers un port de Noyau. */
export function parseServeStatus(stdout, ports = []) {
  let parsed;
  try { parsed = JSON.parse(stdout || "{}"); } catch { return { serving: false, url: null }; }
  for (const [hostPort, web] of Object.entries(parsed?.Web || {})) {
    for (const handler of Object.values(web?.Handlers || {})) {
      const target = String(handler?.Proxy || "");
      const port = Number(/:(\d+)(?:\/|$)/.exec(target)?.[1]);
      if (ports.includes(port)) {
        const [host, publicPort] = hostPort.split(/:(?=\d+$)/);
        return { serving: true, url: `https://${host}${publicPort && publicPort !== "443" ? `:${publicPort}` : ""}`, target };
      }
    }
  }
  return { serving: false, url: null };
}

export async function tailscaleServeStatus({ bin, run, ports }) {
  if (!bin) return { serving: false, url: null };
  try { return parseServeStatus((await run(bin, ["serve", "status", "--json"], { timeout: 4000 })).stdout, ports); }
  catch { return { serving: false, url: null }; }
}

/**
 * Adresse à scanner ou à saisir sur le téléphone : l'URL publique ; en VPN, l'URL HTTPS de tailscale serve
 * (certificat reconnu) puis l'adresse VPN ; sinon le réseau local en HTTPS.
 */

/**
 * Points de sécurité selon le mode. level : ok | warn | danger.
 * auth : { signup: closed|approval|open, picker }, admins : [{ name, passkeys }].
 */

const TLS_ERRORS = new Set(["DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_UNTRUSTED"]);

function request(url, { ca, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const secure = target.protocol === "https:";
    // rejectUnauthorized explicite : la vérification ignore NODE_TLS_REJECT_UNAUTHORIZED.
    const options = { method: "GET", headers: { accept: "application/json", "user-agent": "noyau-exposure-check" }, timeout: timeoutMs, ...(secure ? { rejectUnauthorized: true, servername: net(target.hostname) ? undefined : target.hostname, ...(ca ? { ca } : {}) } : {}) };
    const req = (secure ? https : http).request(target, options, (response) => {
      const cert = secure ? response.socket.getPeerCertificate?.() : null;
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { if (body.length < 20000) body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body, cert }));
    });
    req.on("timeout", () => req.destroy(Object.assign(new Error("Pas de réponse (délai dépassé)."), { code: "ETIMEDOUT" })));
    req.on("error", reject);
    req.end();
  });
}
const net = (host) => /^[\d.]+$|:/.test(host);

function socketProbe(url, { ca, timeoutMs, instanceId }) {
  return new Promise((resolve) => {
    const target = new URL(PROBE_SOCKET_PATH, url);
    target.protocol = target.protocol === "https:" ? "wss:" : "ws:";
    let done = false;
    const finish = (result) => { if (done) return; done = true; clearTimeout(timer); try { socket.terminate(); } catch { /* déjà fermé */ } resolve(result); };
    const socket = new WebSocket(target, { rejectUnauthorized: true, ...(ca ? { ca } : {}), handshakeTimeout: timeoutMs, headers: { origin: new URL(url).origin } });
    const timer = setTimeout(() => finish({ ok: false, detail: "Pas de réponse WebSocket (délai dépassé) : le proxy transmet-il Upgrade et Connection ?" }), timeoutMs);
    socket.on("message", (data) => {
      let message = {};
      try { message = JSON.parse(String(data)); } catch { /* ignoré */ }
      finish(message.instance === instanceId ? { ok: true, detail: `WebSocket ${target.protocol === "wss:" ? "chiffré (wss)" : "en clair (ws)"} établi jusqu'à Noyau.` } : { ok: false, detail: "Une WebSocket répond, mais pas celle de ce Noyau." });
    });
    socket.on("unexpected-response", (_request, response) => finish({ ok: false, detail: `Le serveur refuse la WebSocket (HTTP ${response.statusCode}) : le proxy doit transmettre Upgrade et Connection.` }));
    socket.on("error", (error) => finish({ ok: false, detail: `WebSocket impossible : ${error.message}` }));
  });
}

/** Certificat en PEM : l'autorité locale peut être en DER (.cer installable sur iPhone et Android). */
export function pemOf(certificate) {
  if (!certificate) return null;
  const buffer = Buffer.isBuffer(certificate) ? certificate : Buffer.from(String(certificate));
  if (buffer.subarray(0, 64).toString("latin1").includes("-----BEGIN")) return buffer.toString("utf8");
  return `-----BEGIN CERTIFICATE-----\n${buffer.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`;
}

const certDetail = (cert) => {
  if (!cert?.valid_to) return "";
  const end = new Date(cert.valid_to).getTime();
  const days = Math.floor((end - Date.now()) / 86400000);
  // Certificats courts (Let's Encrypt 6 jours, Caddy interne 12 h) : « bientôt » = dernier tiers de leur durée de vie.
  const lifetime = end - new Date(cert.valid_from || cert.valid_to).getTime();
  const expiring = end - Date.now() < Math.min(14 * 86400000, lifetime / 3);
  const issuer = cert.issuer?.O || cert.issuer?.CN || "?";
  const hours = Math.max(0, Math.floor((end - Date.now()) / 3600000));
  const left = days >= 1 ? `${days} ${days < 2 ? "jour" : "jours"}` : `${hours} ${hours < 2 ? "heure" : "heures"}`;
  return { days, expiring, issuer, text: `émis par ${issuer}, valable encore ${left}` };
};

/**
 * Vérification réelle : l'URL est appelée comme le ferait le téléphone.
 * localCa : certificat de l'autorité locale Noyau, accepté en second recours (réseau local, VPN).
 * Chaque check : { id, ok: true | false | null (avertissement), label, detail }.
 */
export async function checkAccess(url, { instanceId, mode = "local", behindProxy = false, localCa = null, timeoutMs = 8000, redirected = false } = {}) {
  const checks = [];
  const add = (id, ok, label, detail) => checks.push({ id, ok, label, detail });
  let target;
  try { target = new URL(url); if (!/^https?:$/.test(target.protocol)) throw new Error(); } catch {
    add("reach", false, "Adresse", "Adresse invalide : elle commence par https://.");
    return { url, ok: false, checks };
  }
  const probeUrl = new URL(PROBE_PATH, target).href;
  let result = null, ca = null, trust = "public";
  try { result = await request(probeUrl, { timeoutMs }); }
  catch (error) {
    if (TLS_ERRORS.has(error.code) && localCa) {
      try { ca = [...tls.rootCertificates, pemOf(localCa)]; result = await request(probeUrl, { ca, timeoutMs }); trust = "local"; }
      catch (second) { add("reach", false, "Accès", `Injoignable : ${second.message}`); }
    } else if (TLS_ERRORS.has(error.code)) {
      add("certificate", false, "Certificat", `Refusé (${error.code}) : utilise un certificat reconnu (Let's Encrypt, tunnel, tailscale serve).`);
    } else {
      add("reach", false, "Accès", `Injoignable depuis cette machine : ${error.message}${mode === "direct" ? " (si ta box ne gère pas le « hairpin NAT », teste depuis le téléphone en 4G)" : ""}.`);
    }
  }
  if (!result) return { url, ok: false, checks };

  // Redirection vers HTTPS (port d'entrée en HTTP) : on suit une fois et on le signale.
  const location = result.status >= 300 && result.status < 400 ? result.headers.location : null;
  if (location && !redirected) {
    const next = new URL(location, probeUrl);
    if (next.protocol === "https:") {
      const followed = await checkAccess(next.origin + target.pathname.replace(/\/$/, ""), { instanceId, mode, behindProxy, localCa, timeoutMs, redirected: true });
      return { ...followed, checks: [{ id: "redirect", ok: null, label: "Adresse", detail: `${target.origin} redirige vers ${next.origin} : donne directement cette adresse aux appareils.` }, ...followed.checks] };
    }
  }

  let body = {};
  try { body = JSON.parse(result.body); } catch { /* pas du JSON */ }
  if (result.status === 200 && body.instance === instanceId) add("reach", true, "Accès", `${target.origin} mène bien à ce Noyau.`);
  else if (result.status === 200 && body.instance) add("reach", false, "Accès", "Cette adresse mène à un autre serveur Noyau.");
  else add("reach", false, "Accès", `Cette adresse répond (HTTP ${result.status}) mais pas comme Noyau : vérifie la cible du proxy ou du tunnel.`);

  if (target.protocol === "https:") {
    const cert = certDetail(result.cert);
    if (trust === "local") add("certificate", EXPOSED_MODES.has(mode) ? false : null, "Certificat", `Autorité locale Noyau${cert ? ` (${cert.text})` : ""} : chaque appareil doit l'installer (/noyau-ca.cer).${EXPOSED_MODES.has(mode) ? " Exposé sur Internet, prends un certificat reconnu." : ""}`);
    else if (cert?.expiring) add("certificate", null, "Certificat", `Reconnu, mais expire bientôt : ${cert.text}. Vérifie le renouvellement automatique.`);
    else add("certificate", true, "Certificat", `Reconnu par les appareils${cert ? ` : ${cert.text}` : ""}.`);
  } else {
    add("certificate", false, "Certificat", "Pas de HTTPS : le navigateur refuse les cookies Secure et l'application exige https://.");
  }

  const cookies = [].concat(result.headers["set-cookie"] || []);
  const probeCookie = cookies.find((line) => line.startsWith(`${PROBE_COOKIE}=`));
  if (!probeCookie) add("cookie", false, "Cookies", "Le cookie de test n'est pas revenu : le proxy filtre-t-il Set-Cookie ?");
  else if (!/;\s*Secure/i.test(probeCookie)) add("cookie", false, "Cookies", "Le cookie a perdu l'attribut Secure en route.");
  else if (target.protocol !== "https:") add("cookie", false, "Cookies", "Cookie Secure servi en HTTP : le navigateur le jettera, la session ne tiendra pas.");
  else add("cookie", true, "Cookies", "Cookie de session Secure, HttpOnly et SameSite transmis intact.");

  const seen = body.seen || {};
  if (body.instance) {
    const hostOk = !seen.host || seen.host === target.host;
    if (behindProxy) {
      if (seen.protocol !== "https" && target.protocol === "https:") add("proxy", false, "En-têtes proxy", "Noyau voit la requête en HTTP : le proxy n'envoie pas X-Forwarded-Proto, ou son adresse n'est pas dans trust-proxy.");
      else if (!seen.forwarded) add("proxy", false, "En-têtes proxy", "Aucun X-Forwarded-For reçu : l'adresse réelle des visiteurs est perdue (limitation des tentatives faussée).");
      else if (!hostOk) add("proxy", null, "En-têtes proxy", `Noyau voit l'hôte ${seen.host} au lieu de ${target.host} : transmets Host (ou X-Forwarded-Host), sinon les passkeys échouent.`);
      else add("proxy", true, "En-têtes proxy", `X-Forwarded-Proto, -For et Host reçus ; visiteur vu depuis ${seen.ip}.`);
    } else if (seen.forwarded && !seen.secure && target.protocol === "https:") {
      add("proxy", false, "En-têtes proxy", "Un proxy ou un tunnel est devant Noyau, mais Noyau n'est pas en mode proxy : choisis le mode Tunnel ou Reverse proxy.");
    } else if (!hostOk) {
      add("proxy", null, "Hôte", `Noyau voit l'hôte ${seen.host} au lieu de ${target.host} : les passkeys liées à ${target.hostname} peuvent échouer.`);
    } else {
      add("proxy", true, "Connexion", seen.secure ? "HTTPS vu de bout en bout par Noyau." : "Connexion directe.");
    }
  }

  const socket = await socketProbe(target.origin + target.pathname.replace(/\/$/, "") + "/", { ca, timeoutMs, instanceId });
  add("websocket", socket.ok, "WebSocket (terminaux)", socket.detail);
  return { url: target.origin + target.pathname.replace(/\/$/, ""), ok: checks.every((check) => check.ok !== false), checks };
}
