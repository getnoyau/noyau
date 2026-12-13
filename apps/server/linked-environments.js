// SPDX-License-Identifier: AGPL-3.0-only
// Linked Noyau environments (multi-machine): pin/rename favorite machines, health check, and thread handoff.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { seal, open } from "./vault.js";
import { keepsStoredKey } from "../../packages/shared/stored-key.js";

function cleanUrl(raw) {
  const url = new URL(String(raw || "").trim());
  if (!["http:", "https:"].includes(url.protocol)) throw Object.assign(new Error("Environment URL must be http or https."), { statusCode: 400 });
  return url.origin;
}

// The cipher takes 32 bytes; a secret of that exact size stays as is, so tokens already saved still open.
const cipherKey = (secret) => (Buffer.byteLength(secret) === 32 ? secret : crypto.createHash("sha256").update(`linked-environments:${secret}`).digest());

export class LinkedEnvironmentsStore {
  constructor(file, secretKey) {
    this.file = file;
    this.key = cipherKey(secretKey);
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
    const origin = cleanUrl(url);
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
      const url = cleanUrl(patch.url);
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
