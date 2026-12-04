// SPDX-License-Identifier: AGPL-3.0-only
// DNS rebinding: an external page points its own name to Noyau's IP, then reads its responses as if they came from it.
// The browser then sends that name in Host: only the instance's expected names are served (IP address, localhost, machine name,
// *.ts.net, public URL, admin-added names). Applies to the UI, WebSockets and the preview and script ports.
import http from "node:http";
import net from "node:net";
import os from "node:os";

const NAME = /^(\*\.)?[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/;

/** List "a.com, *.b.com" → valid lowercase names; throws a readable error on an invalid name. */
export function parseHostList(value) {
  const items = (Array.isArray(value) ? value : String(value || "").split(/[\s,]+/)).map((item) => String(item).trim().toLowerCase().replace(/\.$/, "")).filter(Boolean);
  for (const item of items) if (!NAME.test(item) || item.length > 253) throw Object.assign(new Error(`Invalid hostname: ${item} (e.g. noyau.example.com or *.example.com).`), { code: "INVALID_ALLOWED_HOST" });
  return [...new Set(items)];
}

/** Name without port or brackets, lowercase; "" if the header is absent. */
export function hostName(header) {
  const text = String(header || "").trim().toLowerCase();
  if (!text) return "";
  if (text.startsWith("[")) return text.slice(1, text.indexOf("]") > 0 ? text.indexOf("]") : undefined);
  const colons = text.split(":").length - 1;
  return (colons === 1 ? text.slice(0, text.indexOf(":")) : text).replace(/\.$/, "");
}

/** Builds the rule; `extra()` is re-read on every call so an admin addition applies without restart. */
export function createHostPolicy({ publicUrl = "", extra = () => [], machine = os.hostname() } = {}) {
  const fixed = new Set(["localhost"]);
  const host = String(machine || "").toLowerCase();
  if (host) for (const name of [host, `${host}.local`, `${host}.lan`, `${host}.home`]) fixed.add(name);
  try { if (publicUrl) fixed.add(hostName(new URL(publicUrl).host)); } catch { /* invalid URL ignored */ }
  const allowed = (header) => {
    const name = hostName(header);
    // Without Host (HTTP/1.0, probes): a browser always sends it, so the attack is not possible.
    if (!name || net.isIP(name)) return true;
    if (fixed.has(name) || name.endsWith(".localhost") || name.endsWith(".ts.net")) return true;
    return extra().some((item) => item.startsWith("*.") ? name.endsWith(item.slice(1)) : item === name);
  };
  allowed.automatic = () => [...fixed, "*.localhost", "*.ts.net"];
  return allowed;
}

const HOST_REFUSED = "This Noyau instance does not recognize this address. If you own this hostname, add it under Administration › External access › Accepted names.";

export function refuseHttp(response) {
  response.writeHead(421, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  response.end(`${HOST_REFUSED}\n`);
}

export function refuseUpgrade(socket) {
  if (!socket.writable) return socket.destroy();
  socket.end(`HTTP/1.1 421 Misdirected Request\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n${HOST_REFUSED}\n`);
}

const WILDCARD_HOSTS = new Set(["", "0.0.0.0", "::", "[::]"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Addresses the preview gate binds: those of the main server, plus loopback, which the preview proxy and port probes use. */
export function gateHosts(serverHost) {
  const host = String(serverHost ?? "").trim();
  if (WILDCARD_HOSTS.has(host)) return [host.replace(/^\[|\]$/g, "") || "0.0.0.0"];
  if (LOOPBACK_HOSTS.has(host) || /^127\./.test(host)) return ["127.0.0.1"];
  return ["127.0.0.1", host.replace(/^\[|\]$/g, "")];
}

/**
 * Gateway in front of a dev server: listens on the public port, checks Host on every request and relays to 127.0.0.1:target.
 * The dev server only listens on the machine: the network reaches it only through this check.
 */
export async function startHostGate({ port, target, host = "127.0.0.1", allowed }) {
  const hosts = Array.isArray(host) ? host : [host];
  const first = await startGateListener({ port, target, host: hosts[0], allowed });
  const extra = [];
  try {
    for (const address of hosts.slice(1)) extra.push(await startGateListener({ port: first.port, target, host: address, allowed }));
  } catch (error) {
    first.close();
    for (const gate of extra) gate.close();
    throw error;
  }
  return { port: first.port, close: () => { first.close(); for (const gate of extra) gate.close(); } };
}

function startGateListener({ port, target, host, allowed }) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
  const server = http.createServer((request, response) => {
    if (!allowed(request.headers.host)) return refuseHttp(response);
    const upstream = http.request({ host: "127.0.0.1", port: target, method: request.method, path: request.url, headers: request.headers, agent }, (reply) => {
      response.writeHead(reply.statusCode || 502, reply.rawHeaders.length ? rawToObject(reply.rawHeaders) : reply.headers);
      reply.pipe(response);
    });
    upstream.on("error", () => { if (!response.headersSent) response.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" }); response.end("Preview server unreachable.\n"); });
    request.pipe(upstream);
  });
  server.on("upgrade", (request, socket, head) => {
    if (!allowed(request.headers.host)) return refuseUpgrade(socket);
    const upstream = net.connect(target, "127.0.0.1", () => {
      const lines = [`${request.method} ${request.url} HTTP/${request.httpVersion}`];
      for (let index = 0; index < request.rawHeaders.length; index += 2) lines.push(`${request.rawHeaders[index]}: ${request.rawHeaders[index + 1]}`);
      upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head?.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    const close = () => { socket.destroy(); upstream.destroy(); };
    upstream.on("error", close);
    socket.on("error", close);
  });
  server.on("clientError", (_error, socket) => socket.destroy());
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      let closed = false;
      resolve({ port: server.address().port, close: () => { if (closed) return; closed = true; agent.destroy(); server.closeAllConnections?.(); server.close(); } });
    });
  });
}

/** Free port on 127.0.0.1, chosen by the system: the dev server's internal port behind the gateway. */
export function loopbackPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
}

// Keeps repeated headers (Set-Cookie) and their case.
function rawToObject(raw) {
  const out = {};
  for (let index = 0; index < raw.length; index += 2) {
    const key = raw[index], value = raw[index + 1];
    if (out[key] === undefined) out[key] = value;
    else out[key] = [].concat(out[key], value);
  }
  return out;
}
