// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Looks for other Noyau on the same network (the announce of wifi-discovery.js). What it finds is only a suggestion: the
// pairing code and, later, the pinned key decide whether to talk.
import createMdns from "multicast-dns";
import { SERVICE } from "../wifi-discovery.js";
import { isPeerAddress } from "./limits.js";

export function discover({ factory = createMdns, waitMs = 2000, ownId = "" } = {}) {
  return new Promise((resolve) => {
    let mdns;
    try { mdns = factory(); } catch { resolve([]); return; }
    const srv = new Map(), txt = new Map(), a = new Map();
    const done = () => {
      clearTimeout(timer);
      try { mdns.destroy(); } catch {}
      const found = [];
      for (const [instance, record] of srv) {
        const fields = Object.fromEntries((txt.get(instance) || []).map((item) => String(item).split("=")).filter((pair) => pair.length === 2));
        const host = a.get(record.target);
        if (!host || !isPeerAddress(host) || fields.id === ownId) continue;
        found.push({ name: String(fields.name || "Noyau").slice(0, 40), address: `${host}:${Number(record.port)}` });
      }
      resolve(found.slice(0, 64));
    };
    const timer = setTimeout(done, waitMs);
    mdns.on("error", done);
    mdns.on("response", (packet) => {
      for (const item of [...(packet.answers || []), ...(packet.additionals || [])]) {
        const name = String(item.name);
        if (!name.endsWith(SERVICE) && item.type !== "A") continue;
        if (item.type === "SRV") srv.set(name, item.data);
        if (item.type === "TXT") txt.set(name, [item.data].flat().map(String));
        if (item.type === "A" && !a.has(name)) a.set(name, item.data);
      }
    });
    mdns.query({ questions: [{ name: SERVICE, type: "PTR" }] });
  });
}
