// SPDX-License-Identifier: AGPL-3.0-only
// Strict sandbox network: an isolated agent of a project in strict mode has no network of its own. Its only ways out are
// two Unix sockets of this server, mounted at SANDBOX_NET_DIR: an HTTPS (CONNECT) proxy that lets through the project's
// allowed hosts, and a pipe to the Noyau API. net-bridge.mjs turns them back into loopback ports inside the sandbox.
import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

export const SANDBOX_NET_DIR = "/tmp/noyau-net";
export const PROXY_PORT = 3128;
export const BRIDGE_SCRIPT = path.join(path.dirname(new URL(import.meta.url).pathname), "net-bridge.mjs");
// What an agent needs to work at all: its engine, Git hosting and package registries. The project adds the rest.
export const DEFAULT_ALLOWED_HOSTS = [
  "api.anthropic.com", "*.anthropic.com", "claude.ai", "*.claude.ai", "*.claude.com",
  "github.com", "*.github.com", "*.githubusercontent.com", "gitlab.com", "bitbucket.org",
  "registry.npmjs.org", "registry.yarnpkg.com", "pypi.org", "files.pythonhosted.org", "proxy.golang.org", "crates.io", "static.crates.io", "index.crates.io",
];
const MAX_HOSTS = 100;
const MAX_HEADER_BYTES = 8192;
const CONNECT_TIMEOUT_MS = 15_000;
// SSH for git, HTTPS for everything else. Plain HTTP would carry the request in clear through the proxy: refused.
const PORTS = new Set([443, 22]);
const HOST = /^(\*\.)?(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const MAX_SOCKET_PATH_BYTES = 107;

const PRIVATE = new net.BlockList();
for (const [address, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16], ["224.0.0.0", 4], ["240.0.0.0", 4]]) PRIVATE.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]]) PRIVATE.addSubnet(address, prefix, "ipv6");

/** A project's own hosts, cleaned: lowercase names, "*.example.com" for every subdomain, no IP, no port. */
export function cleanHosts(input) {
  const list = Array.isArray(input) ? input : String(input || "").split(/[\s,]+/);
  return [...new Set(list.map((item) => String(item).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter((item) => HOST.test(item)))].slice(0, MAX_HOSTS);
}

/** A project's strict sandbox as stored: { on, hosts }. Off and empty when missing or malformed. */
export function strictSandboxOf(project) {
  const value = project?.strictSandbox;
  return { on: value?.on === true, hosts: cleanHosts(value?.hosts || []) };
}

export function hostAllowed(host, hosts) {
  const name = String(host || "").toLowerCase().replace(/\.$/, "");
  return hosts.some((rule) => (rule.startsWith("*.") ? name.endsWith(rule.slice(1)) && name.length > rule.length - 1 : name === rule));
}

// An IPv4-mapped IPv6 rule would match every IPv4 address in a BlockList: mapped addresses are checked as IPv4 instead.
export function privateAddress(address) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(String(address));
  if (mapped) return PRIVATE.check(mapped[1], "ipv4");
  return PRIVATE.check(address, net.isIPv6(address) ? "ipv6" : "ipv4");
}

/** "CONNECT host:port HTTP/1.1" → { host, port }, or null. */
export function connectTarget(head) {
  const match = /^CONNECT ([^\s:]+|\[[^\]]+\]):(\d{1,5}) HTTP\/1\.[01]\r?$/m.exec(String(head).split("\n")[0]);
  return match ? { host: match[1].toLowerCase(), port: Number(match[2]) } : null;
}

const refuse = (socket, status, text) => socket.end(`HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nNoyau strict sandbox: ${text}\n`);

/**
 * One proxy and one API pipe per project. hostsFor(projectId) is read on every connection, so a change applies at once.
 * api: { host, port } of the Noyau server, as agents reach it on the machine.
 */
export class NetworkGate {
  constructor({ dir, api, hostsFor, lookup = (host) => dns.lookup(host, { all: true }), connect = (options) => net.connect(options), log = () => {} }) {
    Object.assign(this, { dir, api, hostsFor, lookup, connect, log });
    this.gates = new Map();
  }

  folder(projectId) { return path.join(this.dir, crypto.createHash("sha256").update(String(projectId)).digest("hex").slice(0, 12)); }

  /** Starts the project's sockets if needed: { dir } to mount at SANDBOX_NET_DIR. */
  async open(projectId) {
    const folder = this.folder(projectId);
    if (this.gates.has(folder)) return { dir: folder };
    if (Buffer.byteLength(path.join(folder, "proxy.sock")) > MAX_SOCKET_PATH_BYTES) throw new Error("Strict sandbox: the data folder path is too long for its sockets.");
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const servers = [
      await this.listen(path.join(folder, "proxy.sock"), (socket) => this.proxy(socket, projectId)),
      await this.listen(path.join(folder, "api.sock"), (socket) => this.pipe(socket, this.api)),
    ];
    this.gates.set(folder, servers);
    return { dir: folder };
  }

  async listen(file, handler) {
    fs.rmSync(file, { force: true });
    const server = net.createServer(handler);
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(file, resolve); });
    fs.chmodSync(file, 0o600);
    return server;
  }

  pipe(client, target) {
    const upstream = this.connect(target);
    client.pipe(upstream).pipe(client);
    const close = () => { client.destroy(); upstream.destroy(); };
    client.on("error", close); upstream.on("error", close);
  }

  proxy(client, projectId) {
    let head = Buffer.alloc(0);
    client.on("error", () => client.destroy());
    const onData = async (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) { if (head.length > MAX_HEADER_BYTES) refuse(client, "431 Request Header Fields Too Large", "request too large."); return; }
      client.off("data", onData);
      client.pause();
      const target = connectTarget(head.subarray(0, end).toString("latin1"));
      if (!target) return refuse(client, "405 Method Not Allowed", "only HTTPS and SSH go out (CONNECT); plain HTTP is refused.");
      const hosts = [...DEFAULT_ALLOWED_HOSTS, ...cleanHosts(this.hostsFor(projectId))];
      if (!PORTS.has(target.port)) return refuse(client, "403 Forbidden", `port ${target.port} is closed; only 443 and 22 are open.`);
      if (net.isIP(target.host.replace(/^\[|\]$/g, "")) || !hostAllowed(target.host, hosts)) {
        this.log(`strict sandbox: ${projectId} refused ${target.host}:${target.port}`);
        return refuse(client, "403 Forbidden", `${target.host} is not an allowed host of this project (Project settings > Agent isolation).`);
      }
      // A name that resolves to the machine or the local network would reach what the sandbox hides.
      const addresses = await this.lookup(target.host).catch(() => []);
      // IPv4 first: many machines have no IPv6 route, and a dead address would only time out.
      const address = [...addresses].sort((a, b) => a.family - b.family).map((item) => item.address).find((item) => !privateAddress(item));
      if (!address) return refuse(client, "502 Bad Gateway", `${target.host} does not resolve to a public address.`);
      const upstream = this.connect({ host: address, port: target.port, timeout: CONNECT_TIMEOUT_MS });
      upstream.once("connect", () => {
        upstream.setTimeout(0);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        const rest = head.subarray(end + 4);
        if (rest.length) upstream.write(rest);
        client.pipe(upstream).pipe(client);
        client.resume();
      });
      upstream.once("timeout", () => upstream.destroy(new Error("timeout")));
      upstream.on("error", () => { if (!client.destroyed) refuse(client, "502 Bad Gateway", `${target.host} did not answer.`); upstream.destroy(); });
      client.on("close", () => upstream.destroy());
    };
    client.on("data", onData);
  }

  close() {
    for (const [folder, servers] of this.gates) {
      for (const server of servers) server.close();
      fs.rmSync(folder, { recursive: true, force: true });
    }
    this.gates.clear();
  }
}

/** What a strict sandbox adds: the bridge before the command, proxy variables and git over SSH through the proxy. */
export function strictNetwork({ node = process.execPath, apiPort, apiProtocol = "https", sshCommand = null }) {
  const proxyUrl = `http://127.0.0.1:${PROXY_PORT}`;
  const sockets = `${SANDBOX_NET_DIR}/proxy.sock`;
  const proxyCommand = `${node} ${BRIDGE_SCRIPT} connect %h %p ${sockets}`;
  return {
    prefix: [node, BRIDGE_SCRIPT, "run", `${PROXY_PORT}=${sockets}`, `${apiPort}=${SANDBOX_NET_DIR}/api.sock`, "--"],
    env: {
      HTTPS_PROXY: proxyUrl, HTTP_PROXY: proxyUrl, https_proxy: proxyUrl, http_proxy: proxyUrl, ALL_PROXY: proxyUrl,
      NO_PROXY: "127.0.0.1,localhost,::1", no_proxy: "127.0.0.1,localhost,::1",
      NOYAU_API_URL: `${apiProtocol}://127.0.0.1:${apiPort}`,
      ...(sshCommand ? { GIT_SSH_COMMAND: `${sshCommand} -o ProxyCommand="${proxyCommand}"` } : {}),
    },
  };
}
