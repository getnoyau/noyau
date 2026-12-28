// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The backup store kept by a paired Noyau. It remembers the hash of every object it sent, so that checking the copy
// asks the keeper to re-read its disk instead of downloading everything.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { peerError, peerRequest, PinnedAgent } from "./client.js";
import { PeerError } from "./limits.js";
import { bodyHash, proofHeaders } from "./signed.js";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const RETRIES = 6;
const BATCH = 1000;

export class PeerStore {
  /**
   * @param {{ addresses: { host: string, port: number }[], pin: string, repository: string, token: string, epoch?: number,
   *   signed?: { identity: import("./identity.js").Identity, groupId: string } | null, ledger?: Record<string, string>, cacheDir?: string, timeoutMs?: number, agent?: PinnedAgent, save?: () => any, candidates?: (() => Promise<{ host: string, port: number }[]>) | null, allowed?: (ip: string) => boolean, wait?: (ms: number) => Promise<any> }} options
   */
  constructor({ addresses, pin, repository, token, epoch = 1, ledger = {}, cacheDir = "", agent, allowed, timeoutMs, save, candidates = null, signed = null, wait = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
    this.addresses = addresses;
    this.repository = repository;
    this.token = token;
    this.epoch = epoch;
    this.cacheDir = cacheDir;
    this.wait = wait;
    this.timeoutMs = timeoutMs;
    this.save = save;
    this.candidates = candidates;
    this.signed = signed;
    this.unsaved = 0;
    /** @type {Record<string, string>} */
    this.ledger = ledger;
    this.agent = agent || new PinnedAgent({ pin, allowed });
    this.owner = crypto.randomBytes(12).toString("hex");
    this.written = new Set();
  }

  /**
   * @param {string} method @param {string} suffix
   * @param {{ query?: Record<string, string>, body?: Buffer | null, json?: any, headers?: Record<string, string> }} [options]
   */
  async call(method, suffix, { query = {}, body = null, json, headers = {} } = {}) {
    const search = new URLSearchParams(query).toString();
    const url = `/api/peer/v1/repositories/${encodeURIComponent(this.repository)}${suffix}${search ? `?${search}` : ""}`;
    const payload = json === undefined ? body : Buffer.from(JSON.stringify(json));
    // In a group, the request is signed by this machine instead of carrying the token of the pairing.
    const who = this.signed
      ? proofHeaders(this.signed.identity, { method, url, groupId: this.signed.groupId, epoch: this.epoch, to: this.repository, body: headers["x-noyau-sha256"] || bodyHash(payload) })
      : { authorization: `Noyau-Peer ${this.token}`, "x-noyau-epoch": String(this.epoch) };
    const all = { ...who, ...(json === undefined ? {} : { "content-type": "application/json" }), ...(body ? { "content-type": "application/octet-stream" } : {}), ...headers };
    for (let attempt = 0; ; attempt += 1) {
      const reached = await this.reach(this.addresses, method, url, all, payload);
      let { response } = reached;
      // None of the known addresses is the keeper: it may have moved on this network.
      if (!response && this.candidates) {
        const others = (await this.candidates()).filter((item) => !this.addresses.some((known) => known.host === item.host && known.port === item.port));
        response = (await this.reach(others, method, url, all, payload)).response;
      }
      if (!response) throw reached.failure || new PeerError(503, "unreachable", "The other Noyau cannot be reached.");
      if (response.status === 429 && attempt < RETRIES) { await this.wait(1000 * 2 ** attempt); continue; }
      return response;
    }
  }

  /** The first address that answers with the pinned key; it goes first from then on. */
  async reach(addresses, method, url, headers, body) {
    let failure = null;
    for (const address of addresses) {
      try {
        const response = await peerRequest(this.agent, address, method, url, { headers, body, timeoutMs: this.timeoutMs });
        this.addresses = [address, ...this.addresses.filter((item) => item !== address)];
        return { response, failure: null };
      } catch (error) {
        // Another machine at one address says more than silence at the others.
        if (failure?.code !== "certificate-changed") failure = error;
      }
    }
    return { response: null, failure };
  }

  async ok(method, suffix, options) {
    const response = await this.call(method, suffix, options);
    if (response.status !== 200) throw peerError(response.status, response.body);
    return response.body.length ? JSON.parse(response.body.toString("utf8")) : {};
  }

  async bytes(query) {
    const response = await this.call("GET", "/object", { query });
    if (response.status === 404) return null;
    if (response.status !== 200) throw peerError(response.status, response.body);
    return response.body;
  }

  async put(name, value) {
    const bytes = Buffer.from(value);
    const hash = sha256(bytes);
    await this.ok("PUT", "/object", { query: { name }, body: bytes, headers: { "x-noyau-sha256": hash, "content-length": String(bytes.length) } });
    this.ledger[name] = hash;
    this.written.add(name);
    // Written as packs are indexed, so a sender killed mid-copy still knows what it sent.
    if (/^(index|snapshots)\//.test(name) || ++this.unsaved >= 200) { this.unsaved = 0; await this.save?.(); }
  }

  /** Index files never change: fetched once, then read here. */
  async get(name) {
    const cached = this.cacheDir && name.startsWith("index/") ? path.join(this.cacheDir, path.basename(name)) : null;
    if (cached) { const bytes = await fs.readFile(cached).catch(() => null); if (bytes) return bytes; }
    const bytes = await this.bytes({ name });
    if (cached && bytes) { await fs.mkdir(this.cacheDir, { recursive: true, mode: 0o700 }); await fs.writeFile(cached, bytes, { mode: 0o600 }); }
    return bytes;
  }

  async range(name, offset, length) {
    const bytes = await this.bytes({ name, offset: String(offset), length: String(length) });
    return bytes && bytes.length === length ? bytes : null;
  }

  async list(dir) { return (await this.ok("GET", "/list", { query: { dir } })).names; }

  async delete(name) {
    await this.ok("DELETE", "/object", { query: { name } });
    delete this.ledger[name];
    this.written.delete(name);
    if (this.cacheDir && name.startsWith("index/")) await fs.rm(path.join(this.cacheDir, path.basename(name)), { force: true });
  }

  async move(from, to) {
    await this.ok("POST", "/move", { json: { from, to } });
    if (this.ledger[from]) { this.ledger[to] = this.ledger[from]; delete this.ledger[from]; }
    this.written.delete(from);
  }

  async modified(name) { return (await this.ok("GET", "/modified", { query: { name } })).at ?? null; }

  async lock() {
    const take = () => this.ok("POST", "/lock", { json: { owner: this.owner } });
    await take();
    const beat = setInterval(() => { take().catch(() => {}); }, 60_000);
    beat.unref();
    return async () => { clearInterval(beat); await this.ok("DELETE", "/lock", { query: { owner: this.owner } }).catch(() => {}); };
  }

  /**
   * The names whose bytes on the keeper's disk are not the ones sent. `names` null checks every object sent. The keeper
   * answers for as many as it can read in a few seconds: the rest is asked again.
   * @param {string[] | null} [names]
   */
  async verify(names = null) {
    const wanted = (names || Object.keys(this.ledger)).filter((name) => this.ledger[name]);
    const bad = [];
    for (let at = 0; at < wanted.length;) {
      const batch = wanted.slice(at, at + BATCH);
      const { hashes, done } = await this.ok("POST", "/hashes", { json: { names: batch } });
      if (!Number.isSafeInteger(done) || done < 1 || done > batch.length) throw new PeerError(502, "failed", "The other Noyau did not check the copy.");
      bad.push(...batch.slice(0, done).filter((name) => hashes[name] !== this.ledger[name]));
      at += done;
    }
    return bad;
  }

  listed(name) { return Boolean(this.ledger[name]); }

  async enlist(name) {
    const bytes = await this.bytes({ name });
    if (bytes) this.ledger[name] = sha256(bytes);
  }

  close() { this.agent.destroy(); }
}
