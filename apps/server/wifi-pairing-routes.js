// SPDX-License-Identifier: AGPL-3.0-only
// HTTP side of Wi-Fi pairing: the phone's public steps (ready, start, reveal, poll) (LAN + TLS only), the signed-in decision,
// and the admin switches. State and rules live in wifi-pairing.js.
import net from "node:net";
import { PairingError } from "./wifi-pairing.js";

// RFC 1918, link-local, ULA and loopback; CGNAT (100.64/10, Tailscale) and public addresses are not "the same Wi-Fi".
export function isPrivateLanAddress(value) {
  let ip = String(value || "").toLowerCase();
  if (ip.startsWith("::ffff:") && net.isIPv4(ip.slice(7))) ip = ip.slice(7);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (net.isIPv6(ip)) return ip === "::1" || /^fe[89ab]/.test(ip) || /^f[cd]/.test(ip);
  return false;
}

const send = (response, error, next) => {
  if (error instanceof PairingError) return response.status(error.status).json({ error: error.message, code: error.code });
  next(error);
};

export function registerWifiPairingPublicRoutes(app, { pairing, address, available }) {
  const guard = (request, response, next) => {
    response.set("Cache-Control", "no-store");
    const ip = address(request);
    // Relayed (Noyau Connect), plain HTTP, browser pages and anything off the local network never reach the protocol.
    const reason = !available() ? "unavailable" : request.noyauHome ? "relayed" : !request.secure ? "insecure" : (request.headers.origin || request.headers["sec-fetch-mode"]) ? "browser" : !isPrivateLanAddress(ip) ? "not-lan" : null;
    if (reason) {
      pairing.audit("wifi-pairing.refused", { ip, reason });
      return response.status(403).json({ error: "Wi-Fi sign-in is only available on the same local network.", code: reason });
    }
    request.pairingIp = ip;
    next();
  };
  app.post("/api/pairing/ready", guard, (request, response, next) => {
    try { response.json(pairing.ready({ ip: request.pairingIp })); } catch (error) { send(response, error, next); }
  });
  app.post("/api/pairing/start", guard, async (request, response, next) => {
    try { response.json(await pairing.start({ phoneKey: request.body?.phoneKey, device: request.body?.device, ip: request.pairingIp })); } catch (error) { send(response, error, next); }
  });
  app.post("/api/pairing/reveal", guard, async (request, response, next) => {
    try { response.json(await pairing.reveal({ pairingId: request.body?.pairingId, phoneNonce: request.body?.phoneNonce, ip: request.pairingIp })); } catch (error) { send(response, error, next); }
  });
  app.post("/api/pairing/poll", guard, (request, response) => {
    response.json(pairing.poll({ pairingId: request.body?.pairingId, ip: request.pairingIp }));
  });
}

export function registerWifiPairingRoutes(app, { pairing, isAdmin, settings, phoneLink, discoveryState, listen = async () => null }) {
  // A person at one of their own sessions: never an agent, an API token, the access key or a chat channel.
  const isPerson = (request) => !request.agentSessionId && !request.apiTokenId && !request.masterAuthenticated && !request.channelApiId;
  const personOnly = (request, response, next) => (isPerson(request) ? next() : response.status(403).json({ error: "Only a signed-in person can let a phone in.", code: "person-only" }));
  app.get("/api/pairing/request", personOnly, (request, response) => response.set("Cache-Control", "no-store").json(pairing.status()));
  // What the settings panel shows. listen tells when Noyau only answers this machine, admin whether it may open it from there.
  app.get("/api/pairing/window", async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json({ enabled: pairing.status().enabled, link: await phoneLink(request), listen: await listen(), admin: Boolean(isAdmin(request)) }); } catch (error) { next(error); }
  });
  app.post("/api/pairing/decide", personOnly, async (request, response, next) => {
    try { response.json(await pairing.decide({ profileId: request.profile.id, pairingId: String(request.body?.pairingId || ""), approve: request.body?.approve === true })); } catch (error) { send(response, error, next); }
  });
  const adminView = () => ({ ...settings.get(), ...discoveryState() });
  app.get("/api/pairing/settings", (request, response) => {
    if (!isAdmin(request)) return response.status(403).json({ error: "Administrators only." });
    response.set("Cache-Control", "no-store").json(adminView());
  });
  app.put("/api/pairing/settings", async (request, response, next) => {
    if (!isAdmin(request)) return response.status(403).json({ error: "Administrators only." });
    try {
      const changes = {};
      for (const key of ["visible", "pairing"]) if (typeof request.body?.[key] === "boolean") changes[key] = request.body[key];
      await settings.set(changes, request);
      response.json(adminView());
    } catch (error) { next(error); }
  });
}
