// SPDX-License-Identifier: AGPL-3.0-only
import { publicError } from "./http-error.js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SessionStore } from "./session-store.js";
import { swallow } from "./observability.js";

// Runners: machines (PC, server, a customer's workstation) linked to Noyau by an outgoing tunnel.
// Token nyr_<id>_<secret> handed over once to the runner; Noyau only keeps its SHA-256.
const TOKEN_RE = /^nyr_([a-f0-9]{16})_([A-Za-z0-9_-]{43})$/;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_TTL_MS = 10 * 60_000;
const MAX_CODES_PER_PROFILE = 5;
const MAX_RUNNERS_PER_PROFILE = 30;
const FAILURE_WINDOW_MS = 10 * 60_000;
const MAX_FAILURES_PER_SOURCE = 10;
const MAX_FAILURES_TOTAL = 60;
const AUDIT_MAX_BYTES = 5 * 1024 * 1024;

const digest = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
const clean = (value, max) => String(value || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().replace(/\s+/g, " ").slice(0, max);
const normalizeCode = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

// Same shape as the common sharing model (ownerId + sharing); read = see the runner, write = use it.
export function runnerAccess(runner, profileId) {
  if (!runner || !profileId) return null;
  if (runner.ownerId === profileId) return "owner";
  const sharing = runner.sharing;
  if (sharing?.mode === "everyone") return sharing.access === "read" ? "read" : "write";
  if (sharing?.mode === "users") return sharing.users?.find((entry) => entry.id === profileId)?.access || null;
  return null;
}

export class RunnerService {
  constructor({ dataDir, now = () => Date.now(), random = crypto.randomBytes }) {
    this.dir = path.join(dataDir, "runners");
    this.store = new SessionStore(path.join(this.dir, "runners.json"));
    this.auditFile = path.join(this.dir, "audit.jsonl");
    Object.assign(this, { now, random });
    this.codes = new Map();
    this.failures = [];
    this.auditQueue = Promise.resolve();
  }

  async load() { await this.store.load(); }

  view(id, runner, profileId) {
    return {
      id,
      name: runner.name,
      hostname: runner.hostname || null,
      os: runner.os || null,
      arch: runner.arch || null,
      version: runner.version || null,
      createdAt: runner.createdAt,
      lastSeenAt: runner.lastSeenAt || null,
      access: runnerAccess(runner, profileId),
      sharing: runner.ownerId === profileId ? runner.sharing || { mode: "private", users: [] } : undefined,
      disabled: runner.disabled || [],
      resources: runner.resources || [],
      detected: runner.detected || [],
      autoUpdate: typeof runner.autoUpdate === "boolean" ? runner.autoUpdate : null,
    };
  }

  list(profileId) {
    return Object.entries(this.store.all())
      .filter(([, runner]) => runnerAccess(runner, profileId))
      .map(([id, runner]) => this.view(id, runner, profileId))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  get(id) { return this.store.get(id); }

  // Key of a resource on its local Noyau port: only profiles that can use the runner receive it.
  keyFor(id, resourceId) {
    const runner = this.store.get(id);
    if (!runner?.keySeed) return null;
    return `nrk_${crypto.createHmac("sha256", runner.keySeed).update(String(resourceId)).digest("base64url").slice(0, 32)}`;
  }

  keyMatches(id, resourceId, candidate) {
    const expected = this.keyFor(id, resourceId);
    if (!expected || typeof candidate !== "string" || candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(expected));
  }

  keys(id, profileId) {
    const runner = this.store.get(id);
    if (!["owner", "write"].includes(runnerAccess(runner, profileId))) return {};
    return Object.fromEntries((runner.resources || []).filter((resource) => resource.kind === "tcp").map((resource) => [resource.id, this.keyFor(id, resource.id)]));
  }

  require(id, profileId, need = "read") {
    const runner = this.store.get(id);
    const access = runnerAccess(runner, profileId);
    const rank = { read: 1, write: 2, owner: 3 };
    if (!access) throw publicError("runner-not-found", "Runner not found.", 404);
    if (rank[access] < rank[need]) throw publicError("runner-owner-required", "Only the runner owner can do this.", 403);
    return runner;
  }

  createCode(profileId) {
    this.sweep();
    const mine = [...this.codes.values()].filter((entry) => entry.profileId === profileId);
    if (mine.length >= MAX_CODES_PER_PROFILE) throw publicError("runner-pending-codes-limit", "Too many pending pairing codes. Wait a few minutes.", 429);
    if (Object.values(this.store.all()).filter((runner) => runner.ownerId === profileId).length >= MAX_RUNNERS_PER_PROFILE) throw publicError("runner-limit", "Runner limit reached.", 409);
    const bytes = this.random(8);
    const raw = [...bytes].map((byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");
    const expiresAt = this.now() + CODE_TTL_MS;
    this.codes.set(digest(raw), { profileId, expiresAt });
    return { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, expiresAt };
  }

  sweep() {
    const now = this.now();
    for (const [key, entry] of this.codes) if (entry.expiresAt <= now) this.codes.delete(key);
    this.failures = this.failures.filter((entry) => entry.at > now - FAILURE_WINDOW_MS);
  }

  // Exchanges a one-time code for a token; failed attempts are limited per source and in total.
  async pair(code, info = {}, source = "") {
    this.sweep();
    if (this.failures.length >= MAX_FAILURES_TOTAL || this.failures.filter((entry) => entry.source === source).length >= MAX_FAILURES_PER_SOURCE) throw publicError("runner-pairing-rate-limit", "Too many attempts. Try again in a few minutes.", 429);
    const key = digest(normalizeCode(code));
    const entry = this.codes.get(key);
    if (!entry || entry.expiresAt <= this.now()) {
      this.failures.push({ at: this.now(), source });
      throw publicError("runner-pairing-code-invalid", "Unknown or expired pairing code.", 401);
    }
    this.codes.delete(key);
    const id = this.random(8).toString("hex");
    const secret = this.random(32).toString("base64url");
    const hostname = clean(info.hostname, 60);
    const runner = {
      ownerId: entry.profileId,
      name: clean(info.name, 60) || hostname || "Runner",
      hostname,
      os: clean(info.os, 20),
      arch: clean(info.arch, 20),
      version: clean(info.version, 40),
      tokenHash: digest(secret),
      keySeed: this.random(32).toString("hex"),
      createdAt: this.now(),
      sharing: { mode: "private", users: [] },
      disabled: [],
      resources: [],
    };
    await this.store.set(id, runner);
    await this.audit({ runnerId: id, ownerId: runner.ownerId, event: "pair", detail: runner.hostname });
    return { id, token: `nyr_${id}_${secret}`, name: runner.name };
  }

  authenticate(token) {
    const match = String(token || "").match(TOKEN_RE);
    if (!match) return null;
    const runner = this.store.get(match[1]);
    if (!runner?.tokenHash) return null;
    const expected = Buffer.from(runner.tokenHash, "hex");
    const actual = Buffer.from(digest(match[2]), "hex");
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
    return { id: match[1], runner };
  }

  async seen(id, patch = {}) {
    const runner = this.store.get(id);
    if (!runner) return;
    await this.store.set(id, { keySeed: runner.keySeed || this.random(32).toString("hex"), ...runner, ...patch, lastSeenAt: this.now() });
  }

  async update(id, profileId, patch = {}) {
    const runner = this.require(id, profileId, "owner");
    const next = { ...runner };
    if (patch.name !== undefined) next.name = clean(patch.name, 60) || runner.name;
    if (Array.isArray(patch.disabled)) next.disabled = [...new Set(patch.disabled.map(String))].slice(0, 100);
    if (patch.sharing !== undefined) next.sharing = normalizeRunnerSharing(patch.sharing, runner.ownerId);
    // Removing someone from the share must invalidate the keys they may have seen.
    const rank = { read: 1, write: 2 };
    const lost = (runner.sharing?.mode === "everyone" && next.sharing.mode !== "everyone") || (runner.sharing?.users || []).some((entry) => (rank[runnerAccess(next, entry.id)] || 0) < rank[entry.access]);
    if (patch.rotateKeys || lost) next.keySeed = this.random(32).toString("hex");
    await this.store.set(id, next);
    return this.view(id, next, profileId);
  }

  async revoke(id, profileId) {
    const runner = this.require(id, profileId, "owner");
    await this.store.remove(id);
    await this.audit({ runnerId: id, ownerId: runner.ownerId, actor: profileId, event: "revoke" });
  }

  // Account deleted: its machines are unpaired. Returns their ids, so the hub can close their connections.
  async removeProfile(profileId) {
    for (const [key, entry] of this.codes) if (entry.profileId === profileId) this.codes.delete(key);
    const ids = Object.entries(this.store.all()).filter(([, runner]) => runner.ownerId === profileId).map(([id]) => id);
    for (const id of ids) await this.revoke(id, profileId);
    return ids;
  }

  async audit(entry) {
    const line = `${JSON.stringify({ at: this.now(), ...entry })}\n`;
    const write = this.auditQueue.then(async () => {
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      const size = await fs.stat(this.auditFile).then((stat) => stat.size, () => 0);
      if (size > AUDIT_MAX_BYTES) await fs.rename(this.auditFile, `${this.auditFile}.1`).catch(swallow("runner.audit.rotate", { ignore: ["ENOENT"] }));
      await fs.appendFile(this.auditFile, line, { mode: 0o600 });
    });
    this.auditQueue = write.catch(() => {});
    return write;
  }

  async history(id, { limit = 200 } = {}) {
    const text = await fs.readFile(this.auditFile, "utf8").catch(() => "");
    const entries = [];
    for (const line of text.split("\n").reverse()) {
      if (!line) continue;
      try { const entry = JSON.parse(line); if (entry.runnerId === id) entries.push(entry); } catch { /* truncated line */ }
      if (entries.length >= limit) break;
    }
    return entries;
  }
}

function normalizeRunnerSharing(value, ownerId) {
  const mode = ["private", "everyone", "users"].includes(value?.mode) ? value.mode : "private";
  const access = value?.access === "read" ? "read" : "write";
  const users = (Array.isArray(value?.users) ? value.users : [])
    .map((entry) => ({ id: String(entry?.id || ""), access: entry?.access === "write" ? "write" : "read" }))
    .filter((entry, index, list) => /^[a-z0-9][a-z0-9-]{0,31}$/.test(entry.id) && entry.id !== ownerId && list.findIndex((other) => other.id === entry.id) === index);
  if (mode === "everyone") return { mode, access, users: [] };
  if (mode === "users" && users.length) return { mode, users };
  return { mode: "private", users: [] };
}
