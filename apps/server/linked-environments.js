// SPDX-License-Identifier: AGPL-3.0-only
// Linked Noyau environments (multi-machine): pin/rename favorite machines, health check, and thread handoff.
import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { cipherKey } from "./secret-box.js";
import { seal, open } from "./vault.js";
import { keepsStoredKey } from "../../packages/shared/stored-key.js";
import { isPrivateAddress } from "./git-url-guard.js";

const LOCAL_NAME = /^[^.]+$|\.(?:local|localhost|lan|internal|home\.arpa)$/i;

/**
 * The token and the conversation travel to this address: in clear, only to this machine, the local network or a VPN.
 * A name with dots (a VPN name, an own domain) is accepted when every address it resolves to is private.
 */
export async function assertPrivateLink(raw, { lookup = dns.lookup } = {}) {
  let url;
  try { url = new URL(String(raw || "").trim()); } catch { throw Object.assign(new Error("Invalid environment URL."), { statusCode: 400 }); }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let isLocal = net.isIP(host) ? isPrivateAddress(host) : LOCAL_NAME.test(host);
  if (!isLocal && url.protocol === "http:" && !net.isIP(host)) {
    const addresses = await lookup(host, { all: true }).catch(() => []);
    isLocal = addresses.length > 0 && addresses.every((entry) => isPrivateAddress(entry.address));
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) throw Object.assign(new Error("Use an https:// address: http is accepted only on the local network."), { statusCode: 400 });
  return url.origin;
}

export const linkedEnvironmentsSecretKey = (signingSecret) => cipherKey("linked-environments", signingSecret);

export class LinkedEnvironmentsStore {
  /** network: { lookup } injected by the tests. */
  constructor(file, secretKey, { network = {} } = {}) {
    this.network = network;
    this.file = file;
    this.key = linkedEnvironmentsSecretKey(secretKey);
    this.items = [];
  }

  async load() {
    try {
      const raw = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.items = Array.isArray(raw?.environments) ? raw.environments : [];
    } catch {
      this.items = [];
    }
    return this.items;
  }

  async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ environments: this.items }, null, 2), { mode: 0o600 });
    await fs.rename(tmp, this.file);
  }

  publicView(item) {
    return {
      id: item.id,
      name: item.name,
      url: item.url,
      pinned: Boolean(item.pinned),
      hasToken: Boolean(item.sealedToken),
      lastStatus: item.lastStatus || null,
      lastVersion: item.lastVersion || null,
      lastLatencyMs: item.lastLatencyMs ?? null,
      lastCheckedAt: item.lastCheckedAt || null,
    };
  }

  list() {
    return [...this.items]
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || a.name.localeCompare(b.name))
      .map((item) => this.publicView(item));
  }

  getRaw(id) {
    const found = this.items.find((item) => item.id === id);
    if (!found) throw Object.assign(new Error("Linked environment not found."), { statusCode: 404 });
    return found;
  }

  tokenFor(item) {
    if (!item?.sealedToken) return "";
    try { return open(this.key, item.sealedToken)?.token || ""; } catch { return ""; }
  }

  async add({ name, url, token = "", pinned = false } = {}) {
    const cleanName = String(name || "").trim().slice(0, 64);
    if (!cleanName) throw Object.assign(new Error("Environment name is required."), { statusCode: 400 });
    const origin = await assertPrivateLink(url, this.network);
    const entry = {
      id: `env-${crypto.randomBytes(6).toString("hex")}`,
      name: cleanName,
      url: origin,
      pinned: Boolean(pinned),
      sealedToken: String(token || "").trim() ? seal(this.key, { token: String(token).trim() }) : null,
      lastStatus: null,
      lastVersion: null,
      lastLatencyMs: null,
      lastCheckedAt: null,
    };
    this.items = [...this.items, entry];
    await this.save();
    return this.publicView(entry);
  }

  async update(id, patch = {}) {
    const entry = this.getRaw(id);
    if (patch.name !== undefined) {
      const cleanName = String(patch.name).trim().slice(0, 64);
      if (!cleanName) throw Object.assign(new Error("Environment name cannot be empty."), { statusCode: 400 });
      entry.name = cleanName;
    }
    if (patch.url !== undefined) {
      const url = await assertPrivateLink(patch.url, this.network);
      if (!keepsStoredKey(entry.url, url)) entry.sealedToken = null;
      entry.url = url;
    }
    if (patch.pinned !== undefined) entry.pinned = Boolean(patch.pinned);
    if (patch.token !== undefined) {
      entry.sealedToken = String(patch.token || "").trim() ? seal(this.key, { token: String(patch.token).trim() }) : null;
    }
    await this.save();
    return this.publicView(entry);
  }

  async remove(id) {
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== id);
    if (this.items.length === before) throw Object.assign(new Error("Linked environment not found."), { statusCode: 404 });
    await this.save();
    return true;
  }

  async ping(id, { fetchFn = fetch } = {}) {
    const entry = this.getRaw(id);
    const started = Date.now();
    try {
      const res = await fetchFn(`${entry.url}/version.json`, { signal: AbortSignal.timeout(6000) });
      const data = res.ok ? await res.json().catch(() => ({})) : {};
      entry.lastStatus = res.ok ? "online" : `http-${res.status}`;
      entry.lastVersion = data?.version || null;
      entry.lastLatencyMs = Date.now() - started;
    } catch {
      entry.lastStatus = "offline";
      entry.lastLatencyMs = Date.now() - started;
    }
    entry.lastCheckedAt = new Date().toISOString();
    await this.save();
    return this.publicView(entry);
  }
}
