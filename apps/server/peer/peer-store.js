// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The backup store kept by a paired Noyau. It remembers the hash of every object it sent, so that checking the copy
// asks the keeper to re-read its disk instead of downloading everything.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { peerError, peerRequest, PinnedAgent } from "./client.js";
import { PeerError } from "./limits.js";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const RETRIES = 6;
const BATCH = 1000;

export class PeerStore {
  /**
   * @param {{ addresses: { host: string, port: number }[], pin: string, repository: string, token: string, epoch?: number,
   *   ledger?: Record<string, string>, cacheDir?: string, agent?: PinnedAgent, allowed?: (ip: string) => boolean, wait?: (ms: number) => Promise<any> }} options
   */
  constructor({ addresses, pin, repository, token, epoch = 1, ledger = {}, cacheDir = "", agent, allowed, wait = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
    this.addresses = addresses;
    this.repository = repository;
    this.token = token;
    this.epoch = epoch;
    this.cacheDir = cacheDir;
    this.wait = wait;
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
    const all = { authorization: `Noyau-Peer ${this.token}`, "x-noyau-epoch": String(this.epoch), ...(json === undefined ? {} : { "content-type": "application/json" }), ...(body ? { "content-type": "application/octet-stream" } : {}), ...headers };
    for (let attempt = 0; ; attempt += 1) {
      let response, failure;
      for (const address of this.addresses) {
        try { response = await peerRequest(this.agent, address, method, url, { headers: all, body: payload }); }
        catch (error) { failure = error; if (error.code === "certificate-changed") continue; continue; }
        // The address that answers goes first.
        if (address !== this.addresses[0]) this.addresses = [address, ...this.addresses.filter((item) => item !== address)];
        break;
      }
      if (!response) throw failure || new PeerError(503, "unreachable", "The other Noyau cannot be reached.");
      if (response.status === 429 && attempt < RETRIES) { await this.wait(1000 * 2 ** attempt); continue; }
      return response;
    }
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
   * The names whose bytes on the keeper's disk are not the ones sent. `names` null checks every object.
   * @param {string[] | null} [names]
   */
  async verify(names = null) {
    const wanted = (names || Object.keys(this.ledger)).filter((name) => this.ledger[name]);
    let held = {};
    if (names === null) held = (await this.ok("POST", "/hashes", { json: {} })).hashes;
    else for (let at = 0; at < wanted.length; at += BATCH) Object.assign(held, (await this.ok("POST", "/hashes", { json: { names: wanted.slice(at, at + BATCH) } })).hashes);
    return wanted.filter((name) => held[name] !== this.ledger[name]);
  }

  close() { this.agent.destroy(); }
}
