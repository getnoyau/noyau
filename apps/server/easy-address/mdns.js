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

const ownAddresses = () => new Set(Object.values(os.networkInterfaces()).flat().map((item) => item?.address));

/** The first easy name no other computer answers to. */
export async function freeName({ factory = createMdns, names = EASY_NAMES, own = ownAddresses, intervalMs = PROBE_INTERVAL_MS } = {}) {
  const taken = new Set();
  let mdns;
  try { mdns = factory({ reuseAddr: true }); } catch { return names[0]; }
  mdns.on("error", () => {});
  mdns.on("warning", () => {});
  mdns.on("response", (packet) => {
    const mine = own();
    for (const record of [...(packet.answers || []), ...(packet.additionals || [])]) {
      if (record.type === "A" && record.ttl !== 0 && !mine.has(record.data)) taken.add(String(record.name).toLowerCase());
    }
  });
  try {
    for (let probe = 0; probe < PROBES; probe += 1) {
      try { mdns.query({ questions: names.map((name) => ({ name, type: "A" })) }); } catch { /* no network: nobody to clash with */ }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  } finally { try { mdns.destroy(); } catch { /* already closed */ } }
  const free = names.find((name) => !taken.has(name));
  if (!free) throw new Error("Every easy name is already used on this network.");
  return free;
}

export class EasyNameResponder {
  constructor({ factory = createMdns, addresses = lanIpv4 } = {}) {
    this.factory = factory;
    this.addresses = addresses;
    /** @type {any} */
    this.mdns = null;
    this.name = "";
  }

  /** Idempotent; an empty name stops it. */
  sync(name) {
    if (name === this.name && (this.mdns || !name)) return;
    this.stop();
    if (!name) return;
    try { this.mdns = this.factory({ reuseAddr: true }); } catch { return; }
    this.name = name;
    this.mdns.on("query", (query) => {
      const types = (query.questions || []).filter((item) => String(item.name).toLowerCase() === name).map((item) => item.type);
      if (types.length) this.#send(TTL_SECONDS);
    });
    // No multicast right now: the next sync tries again.
    this.mdns.on("error", () => this.stop());
    this.mdns.on("warning", () => {});
    this.#send(TTL_SECONDS);
  }

  #send(ttl, done = () => {}) {
    const answers = this.addresses().map((data) => ({ name: this.name, type: "A", ttl, flush: true, data }));
    // Says there is no IPv6 address, so a phone does not wait for one.
    const additionals = [{ name: this.name, type: "NSEC", ttl, flush: true, data: { nextDomain: this.name, rrtypes: ["A"] } }];
    if (!answers.length || !this.mdns) return done();
    try { this.mdns.respond({ answers, additionals }, () => done()); } catch { done(); }
  }

  stop() {
    const mdns = this.mdns;
    if (!mdns) { this.name = ""; return; }
    this.#send(0, () => { try { mdns.destroy(); } catch { /* already closed */ } });
    this.mdns = null; this.name = "";
  }
}
