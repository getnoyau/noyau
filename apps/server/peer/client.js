// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Calls from the source to a keeper. The keeper's public key is checked on each new connection before a single byte of
// the request is written, so a token never reaches another server. No "trust anyway".
import crypto from "node:crypto";
import dns from "node:dns/promises";
import http from "node:http";
import tls from "node:tls";
import { isPeerAddress, PeerError } from "./limits.js";

const TIMEOUT_MS = 60_000;
const pinOf = (socket) => crypto.createHash("sha256").update(socket.getPeerX509Certificate().publicKey.export({ type: "spki", format: "der" })).digest("base64");

/** "host:port" or an https URL, as a person types it. */
export function parseAddress(value) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(String(value)) ? String(value).trim() : `https://${String(value).trim()}`); } catch { throw new PeerError(400, "address", "Type the address of the other Noyau, like 192.168.1.20:4383."); }
  if (url.protocol !== "https:" || !url.hostname) throw new PeerError(400, "address", "The other Noyau is reached over HTTPS.");
  return { host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 443) };
}

/** The address behind the name, which must be on the local network or a VPN. */
async function resolve(host, allowed, lookup) {
  const found = await lookup(host, { all: true }).catch(() => []);
  const ip = found.map((item) => item.address).find(allowed);
  if (!ip) throw new PeerError(400, found.length ? "not-lan" : "unreachable", found.length ? "This address is not on the local network or a VPN." : "The other Noyau cannot be found.");
  return ip;
}

/** An agent whose sockets are handed over only once their key is the pinned one. `seen` receives the key when none is pinned yet. */
export class PinnedAgent extends http.Agent {
  constructor({ pin = null, allowed = isPeerAddress, lookup = dns.lookup } = {}) {
    super({ keepAlive: true, maxSockets: 2 });
    /** @type {string | null} */
    this.pin = pin;
    /** @type {string | null} */
    this.seen = null;
    this.allowed = allowed;
    this.lookup = lookup;
  }

  createConnection(options, callback) {
    resolve(options.host, this.allowed, this.lookup).then((ip) => {
      const socket = tls.connect({ host: ip, port: Number(options.port), rejectUnauthorized: false });
      const fail = (error) => { socket.destroy(); callback(error, undefined); };
      socket.once("error", fail);
      socket.setTimeout(TIMEOUT_MS, () => fail(new PeerError(503, "unreachable", "The other Noyau does not answer.")));
      socket.once("secureConnect", () => {
        const key = pinOf(socket);
        // The first connection fixes the key for the whole agent, pairing included.
        this.pin ||= key;
        this.seen = key;
        if (key !== this.pin) return fail(new PeerError(502, "certificate-changed", "Another machine answers at this address. Nothing was sent."));
        socket.removeListener("error", fail);
        socket.setTimeout(0);
        callback(null, socket);
      });
    }, (error) => callback(error, undefined));
    return undefined;
  }
}

/** One request. Network failures become "unreachable"; an error answer keeps the keeper's code. */
export function peerRequest(agent, { host, port }, method, path, { headers = {}, body = null, maxBytes = 130 * 1024 * 1024, timeoutMs = TIMEOUT_MS } = {}) {
  return new Promise((done, reject) => {
    const failed = (error) => reject(error instanceof PeerError ? error : new PeerError(503, "unreachable", "The other Noyau cannot be reached."));
    const request = http.request({ agent, host, port, method, path, headers: { ...headers, ...(body ? { "content-length": body.length } : {}) } }, (response) => {
      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => { size += chunk.length; if (size > maxBytes) request.destroy(new Error("too big")); else chunks.push(chunk); });
      response.on("error", failed);
      response.on("end", () => done({ status: response.statusCode || 0, body: Buffer.concat(chunks) }));
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error("timeout")));
    request.on("error", failed);
    request.end(body || undefined);
  });
}

export function peerError(status, body) {
  let data = null;
  try { data = JSON.parse(body.toString("utf8")); } catch {}
  return new PeerError(status, data?.code || "failed", typeof data?.error === "string" ? data.error.slice(0, 300) : "The other Noyau refused.");
}
