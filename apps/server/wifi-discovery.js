// SPDX-License-Identifier: AGPL-3.0-only
// mDNS / Bonjour announce of _noyau._tcp so the app finds the computer on the same Wi-Fi.
// multicast-dns (pure JS) rather than Avahi: it also runs on macOS and Windows, needs no daemon or D-Bus, and shares
// UDP 5353 with a system responder (reuseAddr). The TXT record carries no secret and nothing about the user.
import crypto from "node:crypto";
import os from "node:os";
import createMdns from "multicast-dns";

export const SERVICE = "_noyau._tcp.local";
const META = "_services._dns-sd._udp.local";
const TTL = 120;

// Stable per install, unlinkable to the public instance id served by the probe.
export const discoveryId = (instanceId) => crypto.createHash("sha256").update(`noyau-mdns:${instanceId}`).digest("hex").slice(0, 12);

// Label-safe: a hostname may hold spaces or dots, an mDNS instance label holds neither dots nor control characters.
export const machineName = (hostname = os.hostname()) => String(hostname || "").split(".")[0].replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 40) || "Noyau";

// Only private addresses of physical-looking interfaces (no container bridge or VPN), Wi-Fi/Ethernet first.
// bridge100 and up: macOS virtual machine and internet sharing networks, out of a phone's reach.
const VIRTUAL = /^(docker|br-|bridge1\d\d|veth|virbr|vmnet|vboxnet|wg|tun|tap|utun|tailscale|zt|lo)/i;
const PHYSICAL = /^(wl|wlan|wifi|en|eth|Wi-Fi|Ethernet)/i;
const PRIVATE_V4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
export function lanIpv4(interfaces = os.networkInterfaces()) {
  return Object.entries(interfaces)
    .filter(([name]) => !VIRTUAL.test(name))
    .sort(([a], [b]) => Number(PHYSICAL.test(b)) - Number(PHYSICAL.test(a)))
    .flatMap(([, list]) => (list || []).filter((item) => item.family === "IPv4" && !item.internal && PRIVATE_V4.test(item.address)))
    // A /32 is an alias added beside an interface's address: a phone that keeps only one must not get it first.
    .sort((a, b) => Number(a.netmask === "255.255.255.255") - Number(b.netmask === "255.255.255.255"))
    .map((item) => item.address);
}

function discoveryRecords({ id, name, port, addresses }) {
  const instance = `Noyau (${name}) ${id.slice(0, 4)}.${SERVICE}`;
  const target = `noyau-${id}.local`;
  return {
    instance,
    target,
    ptr: { name: SERVICE, type: "PTR", ttl: TTL, data: instance },
    meta: { name: META, type: "PTR", ttl: TTL, data: SERVICE },
    srv: { name: instance, type: "SRV", ttl: TTL, flush: true, data: { port, target, weight: 0, priority: 0 } },
    txt: { name: instance, type: "TXT", ttl: TTL, flush: true, data: [`v=1`, `name=${name}`, `id=${id}`, `port=${port}`, `a=${addresses.slice(0, 4).join(",")}`] },
    a: addresses.map((address) => ({ name: target, type: "A", ttl: TTL, flush: true, data: address })),
  };
}

export class WifiDiscovery {
  constructor({ instanceId, factory = createMdns, hostname = os.hostname, addresses = lanIpv4, log = console.warn, setTimer = setTimeout } = {}) {
    Object.assign(this, { factory, hostname, addresses, log, setTimer });
    this.id = discoveryId(instanceId);
    this.mdns = null;
    this.port = null;
    this.failed = false;
  }

  get running() { return Boolean(this.mdns); }

  #records() {
    return discoveryRecords({ id: this.id, name: machineName(this.hostname()), port: this.port, addresses: this.addresses() });
  }

  #answer(query, from) {
    const records = this.#records();
    const answers = [];
    for (const question of query.questions || []) {
      const name = String(question.name || "").toLowerCase();
      if (name === SERVICE.toLowerCase() && ["PTR", "ANY"].includes(question.type)) answers.push(records.ptr);
      else if (name === META.toLowerCase() && ["PTR", "ANY"].includes(question.type)) answers.push(records.meta);
      else if (name === records.instance.toLowerCase()) {
        if (["SRV", "ANY"].includes(question.type)) answers.push(records.srv);
        if (["TXT", "ANY"].includes(question.type)) answers.push(records.txt);
      } else if (name === records.target.toLowerCase() && ["A", "ANY"].includes(question.type)) answers.push(...records.a);
    }
    if (!answers.length) return;
    const additionals = answers.some((item) => item.type === "PTR" && item.data === records.instance) ? [records.srv, records.txt, ...records.a] : answers.some((item) => item.type === "SRV") ? records.a : [];
    this.#send({ answers, additionals });
    // Routers drop most multicast between cable and Wi-Fi: the phone that asked also gets its own copy.
    if (from?.port && PRIVATE_V4.test(from.address || "")) this.#send({ answers, additionals }, this.mdns, undefined, { address: from.address, port: from.port });
  }

  #send(packet, mdns = this.mdns, done = () => {}, to = undefined) {
    // A send error (no multicast route right now) is dropped: the next query retries.
    try { mdns ? mdns.respond(packet, ...(to ? [to] : []), () => done()) : done(); } catch { done(); }
  }

  #announce(ttl, mdns, done) {
    const records = this.#records();
    const all = [records.ptr, records.srv, records.txt, ...records.a].map((item) => ({ ...item, ttl: ttl ?? item.ttl }));
    this.#send({ answers: all }, mdns, done);
  }

  // Idempotent: called again with a new port, it re-announces.
  start({ port }) {
    if (this.mdns && this.port === port) return;
    if (this.mdns) this.stop();
    this.port = port;
    try {
      this.mdns = this.factory({ reuseAddr: true });
    } catch (error) {
      this.#fail(error);
      return;
    }
    this.mdns.on("query", (query, from) => this.#answer(query, from));
    // No multicast (container, VPN-only host): one quiet line, then nothing.
    this.mdns.on("error", (error) => this.#fail(error));
    this.mdns.on("warning", () => {});
    this.mdns.on("ready", () => { this.failed = false; });
    this.#announce(undefined, this.mdns);
    const again = this.setTimer(() => this.mdns && this.#announce(undefined, this.mdns), 1000);
    again?.unref?.();
  }

  #fail(error) {
    if (!this.failed) this.log(`Annonce Wi-Fi (mDNS) indisponible : ${error?.code || error?.message || error}`);
    this.failed = true;
    const mdns = this.mdns;
    this.mdns = null;
    try { mdns?.destroy(); } catch { /* already closed */ }
  }

  // Goodbye packet (TTL 0) so phones drop the entry right away.
  stop() {
    const mdns = this.mdns;
    if (!mdns) return;
    this.mdns = null;
    const close = () => { try { mdns.destroy(); } catch { /* already closed */ } };
    this.#announce(0, mdns, close);
  }
}
