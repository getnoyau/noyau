// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The easy name on the local network: other devices ask for it by multicast DNS. The computer keeps its own name.
import createMdns from "multicast-dns";
import os from "node:os";
import { lanIpv4 } from "../wifi-discovery.js";
import { EASY_NAMES } from "./certificate.js";

const TTL_SECONDS = 120;
const PROBES = 3;
const PROBE_INTERVAL_MS = 250;

// One socket sends on one network only: a computer on Wi-Fi and Ethernet needs one for each.
const open = (factory, address) => {
  const mdns = factory({ reuseAddr: true, interface: address, bind: "0.0.0.0" });
  mdns.on("warning", () => {});
  return mdns;
};
const close = (mdns) => { try { mdns.destroy(); } catch { /* already closed */ } };

const ownAddresses = () => new Set(Object.values(os.networkInterfaces()).flat().map((item) => item?.address));

/** The first easy name no other computer answers to. */
export async function freeName({ factory = createMdns, names = EASY_NAMES, own = ownAddresses, addresses = lanIpv4, intervalMs = PROBE_INTERVAL_MS } = {}) {
  const taken = new Set(), networks = [];
  for (const address of addresses()) {
    // A network without multicast has nobody to clash with.
    try { networks.push(open(factory, address)); } catch { continue; }
    networks.at(-1).on("error", () => {});
    networks.at(-1).on("response", (packet) => {
      const mine = own();
      for (const record of [...(packet.answers || []), ...(packet.additionals || [])]) {
        if (record.type === "A" && record.ttl !== 0 && !mine.has(record.data)) taken.add(String(record.name).toLowerCase());
      }
    });
  }
  try {
    for (let probe = 0; networks.length && probe < PROBES; probe += 1) {
      for (const mdns of networks) try { mdns.query({ questions: names.map((name) => ({ name, type: "A" })) }); } catch { /* the network went away */ }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  } finally { networks.forEach(close); }
  const free = names.find((name) => !taken.has(name));
  if (!free) throw new Error("Every easy name is already used on this network.");
  return free;
}

export class EasyNameResponder {
  constructor({ factory = createMdns, addresses = lanIpv4 } = {}) {
    this.factory = factory;
    this.addresses = addresses;
    /** @type {Map<string, any>} one announcer per address of this computer */
    this.networks = new Map();
    this.name = "";
  }

  /** Follows the name and the networks of this computer; an empty name stops it. */
  sync(name) {
    const addresses = new Set(name ? this.addresses() : []);
    for (const address of [...this.networks.keys()]) if (name !== this.name || !addresses.has(address)) this.#leave(address);
    this.name = name;
    for (const address of addresses) if (!this.networks.has(address)) this.#join(address);
  }

  stop() { this.sync(""); }

  #join(address) {
    let mdns;
    try { mdns = open(this.factory, address); } catch { return; }
    this.networks.set(address, mdns);
    mdns.on("query", (query) => {
      if ((query.questions || []).some((item) => String(item.name).toLowerCase() === this.name)) this.#send(mdns, address, TTL_SECONDS);
    });
    // No multicast right now: the next sync tries again.
    mdns.on("error", () => { this.networks.delete(address); close(mdns); });
    this.#send(mdns, address, TTL_SECONDS);
  }

  #leave(address) {
    const mdns = this.networks.get(address);
    this.networks.delete(address);
    this.#send(mdns, address, 0, () => close(mdns));
  }

  #send(mdns, address, ttl, done = () => {}) {
    const name = this.name;
    const answers = [{ name, type: "A", ttl, flush: true, data: address }];
    // Says there is no IPv6 address, so a phone does not wait for one.
    const additionals = [{ name, type: "NSEC", ttl, flush: true, data: { nextDomain: name, rrtypes: ["A"] } }];
    try { mdns.respond({ answers, additionals }, () => done()); } catch { done(); }
  }
}
