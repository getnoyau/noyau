// SPDX-License-Identifier: AGPL-3.0-only
// Outside access: 4 modes (local, VPN, tunnel, direct exposure), phone URL,
// security warnings and a real check from the public URL (certificate, Secure cookie, proxy headers, WebSocket).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import WebSocket from "ws";
import { PROBE_KEY_HEADER } from "./probe-key.js";
import { EXPOSED_MODES, PROBE_PATH, PROBE_SOCKET_PATH, PROBE_COOKIE } from "../../packages/shared/exposure-logic.js";

export * from "../../packages/shared/exposure-logic.js";

/** Public instance id (not a secret): proves the tested URL leads to this Noyau. */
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

/** `tailscale serve status --json` : tailnet HTTPS URL if it relays to a Noyau port. */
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

// Addresses a person can put in the phone's QR code when this machine also has a VPN one: the default first, then
// each private address the phone can reach it on. Empty without a VPN: there is nothing to choose.
export function phoneChoices({ url, lan = [], vpn = [], securePort = null }) {
  const isPrivate = (address) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address);
  if (!securePort || !vpn.some(isPrivate)) return [];
  const kindOf = (address) => (vpn.includes(address) ? "vpn" : "lan");
  const choices = [...new Set([...lan, ...vpn])].filter(isPrivate).map((address) => ({ url: `https://${address}:${securePort}`, kind: kindOf(address) }));
  const current = choices.findIndex((choice) => choice.url === url);
  if (current < 0) choices.unshift({ url, kind: "default" });
  else choices.unshift(...choices.splice(current, 1));
  return choices.length > 1 ? choices : [];
}

/**
 * Address to scan or type on the phone: the public URL; on VPN, the tailscale serve HTTPS URL
 * (trusted certificate) then the VPN address; otherwise the local network over HTTPS.
 */

/**
 * Security points per mode. level: ok | warn | danger.
 * auth : { signup: closed|approval|open, picker }, admins : [{ name, passkeys }].
 */

const TLS_ERRORS = new Set(["DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_UNTRUSTED"]);

function request(url, { ca, timeoutMs, probeKey }) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const secure = target.protocol === "https:";
    // Explicit rejectUnauthorized: the check ignores NODE_TLS_REJECT_UNAUTHORIZED.
    const options = { method: "GET", headers: { accept: "application/json", "user-agent": "noyau-exposure-check", ...(probeKey ? { [PROBE_KEY_HEADER]: probeKey } : {}) }, timeout: timeoutMs, ...(secure ? { rejectUnauthorized: true, servername: net(target.hostname) ? undefined : target.hostname, ...(ca ? { ca } : {}) } : {}) };
    const req = (secure ? https : http).request(target, options, (response) => {
      const cert = secure ? response.socket.getPeerCertificate?.() : null;
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { if (body.length < 20000) body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body, cert }));
    });
    req.on("timeout", () => req.destroy(Object.assign(new Error("No response (timed out)."), { code: "ETIMEDOUT" })));
    req.on("error", reject);
    req.end();
  });
}
const net = (host) => /^[\d.]+$|:/.test(host);

function socketProbe(url, { ca, timeoutMs, instanceId, probeKey }) {
  return new Promise((resolve) => {
    const target = new URL(PROBE_SOCKET_PATH, url);
    target.protocol = target.protocol === "https:" ? "wss:" : "ws:";
    let done = false;
    const finish = (result) => { if (done) return; done = true; clearTimeout(timer); try { socket.terminate(); } catch { /* already closed */ } resolve(result); };
    const socket = new WebSocket(target, { rejectUnauthorized: true, ...(ca ? { ca } : {}), handshakeTimeout: timeoutMs, headers: { origin: new URL(url).origin, ...(probeKey ? { [PROBE_KEY_HEADER]: probeKey } : {}) } });
    const timer = setTimeout(() => finish({ ok: false, detail: "No WebSocket response (timed out): does the proxy forward Upgrade and Connection?" }), timeoutMs);
    socket.on("message", (data) => {
      let message = {};
      try { message = JSON.parse(String(data)); } catch { /* ignored */ }
      finish(message.instance === instanceId ? { ok: true, detail: `WebSocket ${target.protocol === "wss:" ? "encrypted (wss)" : "plaintext (ws)"} connected to Noyau.` } : { ok: false, detail: "A WebSocket responded, but not from this Noyau instance." });
    });
    socket.on("unexpected-response", (_request, response) => finish({ ok: false, detail: `Server refused WebSocket (HTTP ${response.statusCode}): the proxy must forward Upgrade and Connection.` }));
    socket.on("error", (error) => finish({ ok: false, detail: `WebSocket failed: ${error.message}` }));
  });
}

/** Certificate as PEM: the local authority may be DER (.cer installable on iPhone and Android). */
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
  // Short-lived certificates (Let's Encrypt 6 days, internal Caddy 12 h): "soon" = last third of their lifetime.
  const lifetime = end - new Date(cert.valid_from || cert.valid_to).getTime();
  const expiring = end - Date.now() < Math.min(14 * 86400000, lifetime / 3);
  const issuer = cert.issuer?.O || cert.issuer?.CN || "?";
  const hours = Math.max(0, Math.floor((end - Date.now()) / 3600000));
  const left = days >= 1 ? `${days} ${days < 2 ? "day" : "days"}` : `${hours} ${hours < 2 ? "hour" : "hours"}`;
  return { days, expiring, issuer, text: `issued by ${issuer}, valid for ${left}` };
};

/**
 * Real check: the URL is called as the phone would.
 * localCa: Noyau local authority certificate, accepted as a second resort (local network, VPN).
 * Chaque check : { id, ok: true | false | null (avertissement), label, detail }.
 */
export async function checkAccess(url, { instanceId, mode = "local", behindProxy = false, localCa = null, probeKey = null, timeoutMs = 8000, redirected = false } = {}) {
  const checks = [];
  const add = (id, ok, label, detail) => checks.push({ id, ok, label, detail });
  let target;
  try { target = new URL(url); if (!/^https?:$/.test(target.protocol)) throw new Error(); } catch {
    add("reach", false, "URL", "Invalid URL: must start with https://.");
    return { url, ok: false, checks };
  }
  const probeUrl = new URL(PROBE_PATH, target).href;
  let result = null, ca = null, trust = "public";
  try { result = await request(probeUrl, { timeoutMs, probeKey }); }
  catch (error) {
    if (TLS_ERRORS.has(error.code) && localCa) {
      try { ca = [...tls.rootCertificates, pemOf(localCa)]; result = await request(probeUrl, { ca, timeoutMs, probeKey }); trust = "local"; }
      catch (second) { add("reach", false, "Access", `Unreachable: ${second.message}`); }
    } else if (TLS_ERRORS.has(error.code)) {
      add("certificate", false, "Certificate", `Refused (${error.code}): use a trusted certificate (Let's Encrypt, tunnel, tailscale serve).`);
    } else {
      add("reach", false, "Access", `Unreachable from this machine: ${error.message}${mode === "direct" ? ' (if your router does not support "hairpin NAT", test from a phone on cellular data)' : ""}.`);
    }
  }
  if (!result) return { url, ok: false, checks };

  // Redirect to HTTPS (HTTP entry port): follow once and report it.
  const location = result.status >= 300 && result.status < 400 ? result.headers.location : null;
  if (location && !redirected) {
    const next = new URL(location, probeUrl);
    if (next.protocol === "https:") {
      const followed = await checkAccess(next.origin + target.pathname.replace(/\/$/, ""), { instanceId, mode, behindProxy, localCa, probeKey, timeoutMs, redirected: true });
      return { ...followed, checks: [{ id: "redirect", ok: null, label: "Address", detail: `${target.origin} redirects to ${next.origin}. Use the destination address directly on your devices.` }, ...followed.checks] };
    }
  }

  let body = {};
  try { body = JSON.parse(result.body); } catch { /* not JSON */ }
  if (result.status === 200 && body.instance === instanceId) add("reach", true, "Access", `${target.origin} reaches this Noyau instance.`);
  else if (result.status === 200 && body.instance) add("reach", false, "Access", "This URL reaches a different Noyau server.");
  else add("reach", false, "Access", `This URL responded (HTTP ${result.status}) but not as Noyau: check the proxy or tunnel target.`);

  if (target.protocol === "https:") {
    const cert = certDetail(result.cert);
    if (trust === "local") add("certificate", EXPOSED_MODES.has(mode) ? false : null, "Certificate", `Local Noyau CA${cert ? ` (${cert.text})` : ""}: each device must install it (/noyau-ca.cer).${EXPOSED_MODES.has(mode) ? " Exposed to the Internet: use a trusted certificate." : ""}`);
    else if (cert?.expiring) add("certificate", null, "Certificate", `Trusted, but expiring soon: ${cert.text}. Check automatic renewal.`);
    else add("certificate", true, "Certificate", `Trusted by devices${cert ? `: ${cert.text}` : ""}.`);
  } else {
    add("certificate", false, "Certificate", "No HTTPS: browsers reject Secure cookies and the app requires https://.");
  }

  const cookies = [].concat(result.headers["set-cookie"] || []);
  const probeCookie = cookies.find((line) => line.startsWith(`${PROBE_COOKIE}=`));
  if (!probeCookie) add("cookie", false, "Cookies", "The test cookie was not returned. Is the proxy filtering Set-Cookie?");
  else if (!/;\s*Secure/i.test(probeCookie)) add("cookie", false, "Cookies", "The cookie lost its Secure attribute in transit.");
  else if (target.protocol !== "https:") add("cookie", false, "Cookies", "The Secure cookie was served over HTTP. The browser will discard it and the session will not persist.");
  else add("cookie", true, "Cookies", "The session cookie retained its Secure, HttpOnly, and SameSite attributes.");

  const seen = body.seen || {};
  if (body.instance) {
    const hostOk = !seen.host || seen.host === target.host;
    if (behindProxy) {
      if (seen.protocol !== "https" && target.protocol === "https:") add("proxy", false, "Proxy headers", "Noyau sees the request as HTTP: the proxy is not sending X-Forwarded-Proto, or its address is not in trust-proxy.");
      else if (!seen.forwarded) add("proxy", false, "Proxy headers", "No X-Forwarded-For received: real visitor IPs are lost (rate limiting is inaccurate).");
      else if (!hostOk) add("proxy", null, "Proxy headers", `Noyau sees host ${seen.host} instead of ${target.host}: forward Host (or X-Forwarded-Host), otherwise passkeys fail.`);
      else add("proxy", true, "Proxy headers", `X-Forwarded-Proto, -For, and Host received; visitor seen from ${seen.ip}.`);
    } else if (seen.forwarded && !seen.secure && target.protocol === "https:") {
      add("proxy", false, "Proxy headers", "A proxy or tunnel is in front of Noyau, but Noyau is not in proxy mode: choose Tunnel or Reverse proxy mode.");
    } else if (!hostOk) {
      add("proxy", null, "Host", `Noyau sees host ${seen.host} instead of ${target.host}: passkeys bound to ${target.hostname} may fail.`);
    } else {
      add("proxy", true, "Connection", seen.secure ? "Noyau sees HTTPS end to end." : "Direct connection.");
    }
  }

  const socket = await socketProbe(target.origin + target.pathname.replace(/\/$/, "") + "/", { ca, timeoutMs, instanceId, probeKey });
  add("websocket", socket.ok, "WebSocket (terminals)", socket.detail);
  return { url: target.origin + target.pathname.replace(/\/$/, ""), ok: checks.every((check) => check.ok !== false), checks };
}
