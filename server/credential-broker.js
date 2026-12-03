// SPDX-License-Identifier: AGPL-3.0-only
// SEC-05: member agents reach Claude through this loopback gateway with a revocable per-agent capability; the broker injects
// the owner's Console API key, which never enters the sandbox. Subscription (claude.ai) tokens are never brokered: Anthropic's
// terms forbid intermediating them for other users. The broker still spends the owner's API budget and cannot stop an
// authorised member from sending data to the model.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { SecretBox, writePrivate } from "./secret-box.js";

const MAX_BODY_BYTES = 32 * 1024 * 1024;
const MAX_CONCURRENT = 16;
const CAPABILITY = /^nyb_[A-Za-z0-9_-]{43}$/;
const API_KEY = /^sk-ant-[A-Za-z0-9_-]{20,250}$/;

export const BROKER_UPSTREAMS = { claude: "https://api.anthropic.com" };
// Only the model endpoints the CLI needs; no path returns or reveals a credential.
const ROUTES = { claude: new Set(["POST /v1/messages", "POST /v1/messages/count_tokens"]) };
const QUERY = /^(\?beta=true)?$/;
// Request headers relayed upstream; everything else (auth, cookies, proxy and forwarding headers, host) is dropped.
const FORWARD = /^(content-type|accept|accept-encoding|anthropic-version|anthropic-beta|user-agent|x-app|x-claude-code-session-id|x-stainless-[a-z0-9-]+)$/;
const DROP_RESPONSE = new Set(["set-cookie", "connection", "keep-alive", "transfer-encoding", "proxy-authenticate", "trailer", "upgrade", "location"]);

const digest = (token) => crypto.createHash("sha256").update(token).digest("hex");

const apiError = (response, status, type, message) => {
  if (response.headersSent) { response.destroy(); return; }
  // An unread request body would otherwise be parsed as the next request on this connection.
  response.req?.resume();
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", connection: "close" });
  response.end(JSON.stringify({ type: "error", error: { type, message } }));
};

/** The owner's Console API key, sealed at rest; only a hint ever leaves this store. */
export class BrokerKeyStore {
  constructor(dir) { this.file = path.join(dir, "broker-keys.json"); this.box = new SecretBox(path.join(dir, "broker-keys.key")); this.sealed = {}; }
  async load() {
    await this.box.load();
    try { this.sealed = JSON.parse(await fs.readFile(this.file, "utf8")) || {}; } catch (error) { if (error.code !== "ENOENT") throw error; this.sealed = {}; }
  }
  get(engine) { return this.box.open(this.sealed[engine]?.key) || null; }
  status(engine) { const hint = this.sealed[engine]?.hint; return { configured: Boolean(this.get(engine)), hint: hint || null }; }
  async set(engine, key) {
    if (!BROKER_UPSTREAMS[engine]) throw Object.assign(new Error(`No broker for ${engine}.`), { statusCode: 400 });
    const value = String(key || "").trim();
    if (!API_KEY.test(value)) throw Object.assign(new Error("Clé API Console invalide (format sk-ant-…)."), { statusCode: 400 });
    this.sealed = { ...this.sealed, [engine]: { key: this.box.seal(value), hint: value.slice(-4), updatedAt: new Date().toISOString() } };
    await writePrivate(this.file, JSON.stringify(this.sealed));
  }
  async clear(engine) {
    const { [engine]: _removed, ...rest } = this.sealed;
    this.sealed = rest;
    await writePrivate(this.file, JSON.stringify(this.sealed));
  }
}

export class CredentialBroker {
  constructor({ apiKey, upstreams = BROKER_UPSTREAMS, enabled = () => true, agent = undefined, host = "127.0.0.1", maxConcurrent = MAX_CONCURRENT, maxBody = MAX_BODY_BYTES, stateFile = null } = {}) {
    Object.assign(this, { apiKey, upstreams, enabled, agent, host, maxConcurrent, maxBody, stateFile });
    this.grants = new Map();
    this.server = null;
    this.port = null;
  }

  async start() {
    if (!this.starting) this.starting = this.open().catch((error) => { this.starting = null; throw error; });
    return this.starting;
  }

  // Agents outlive a Noyau restart in tmux: the same port and the hashed grants come back so they keep working.
  async open() {
    const saved = await this.loadState();
    for (const [hash, grant] of Object.entries(saved.grants || {})) if (/^[a-f0-9]{64}$/.test(hash) && this.upstreams[grant?.engine] && grant.profileId) this.grants.set(hash, { engine: grant.engine, profileId: String(grant.profileId), key: grant.key ? String(grant.key) : null, active: 0 });
    const server = http.createServer((request, response) => { this.handle(request, response).catch(() => apiError(response, 502, "api_error", "Broker error.")); });
    server.headersTimeout = 30_000;
    server.requestTimeout = 0;
    const listen = (port) => new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, this.host, () => { server.off("error", reject); resolve(); }); });
    const preferred = Number(saved.port);
    if (Number.isInteger(preferred) && preferred > 1024 && preferred < 65536) await listen(preferred).catch(() => listen(0)); else await listen(0);
    this.server = server;
    this.port = server.address().port;
    await this.saveState();
    return this.port;
  }

  async loadState() {
    if (!this.stateFile) return {};
    try { const value = JSON.parse(await fs.readFile(this.stateFile, "utf8")); return value && typeof value === "object" ? value : {}; } catch { return {}; }
  }

  saveState() {
    if (!this.stateFile) return Promise.resolve();
    // Only hashes are written: the file cannot be turned back into a capability.
    const grants = Object.fromEntries([...this.grants].map(([hash, { engine, profileId, key }]) => [hash, { engine, profileId, key }]));
    this.saving = (this.saving || Promise.resolve()).then(() => writePrivate(this.stateFile, JSON.stringify({ port: this.port, grants }))).catch(() => {});
    return this.saving;
  }

  async close() {
    const server = this.server;
    this.server = null;
    this.starting = null;
    this.grants.clear();
    if (server) await new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); });
  }

  /** A new capability for one agent; issuing again for the same agent key revokes the previous one. Returns the sandbox env. */
  async issue({ engine = "claude", profileId, key }) {
    if (!this.upstreams[engine]) throw new Error(`No broker for ${engine}.`);
    if (!profileId) throw new Error("A broker capability belongs to one member.");
    const port = await this.start();
    if (key) this.revoke({ key });
    const token = `nyb_${crypto.randomBytes(32).toString("base64url")}`;
    this.grants.set(digest(token), { engine, profileId, key: key || null, active: 0 });
    await this.saveState();
    return { token, env: { ANTHROPIC_BASE_URL: `http://${this.host}:${port}`, ANTHROPIC_AUTH_TOKEN: token } };
  }

  /** Revokes by agent key, by member, or everything (key removed or sharing turned off). Returns how many grants were dropped. */
  revoke({ key, profileId, all = false } = {}) {
    let count = 0;
    for (const [hash, grant] of this.grants) {
      if (all || (key && grant.key === key) || (profileId && grant.profileId === profileId)) { this.grants.delete(hash); count += 1; }
    }
    if (count) void this.saveState();
    return count;
  }

  grantFor(request) {
    const bearer = /^Bearer (\S+)$/.exec(String(request.headers.authorization || ""))?.[1];
    const token = [bearer, String(request.headers["x-api-key"] || "")].find((value) => value && CAPABILITY.test(value));
    return token ? this.grants.get(digest(token)) || null : null;
  }

  async handle(request, response) {
    const grant = this.grantFor(request);
    if (!grant || !this.enabled(grant)) return apiError(response, 401, "authentication_error", "Invalid or revoked Noyau capability.");
    const url = new URL(request.url || "/", "http://broker");
    if (!ROUTES[grant.engine]?.has(`${request.method} ${url.pathname}`) || !QUERY.test(url.search) || /[\\%]/.test(request.url || "")) return apiError(response, 404, "not_found_error", "Not available through the Noyau broker.");
    if (grant.active >= this.maxConcurrent) return apiError(response, 429, "rate_limit_error", "Too many concurrent requests for this agent.");
    const length = Number(request.headers["content-length"]);
    if (Number.isFinite(length) && length > this.maxBody) return apiError(response, 413, "request_too_large", "Request too large.");
    const secret = await this.apiKey?.(grant.engine);
    if (!secret || /[\r\n]/.test(secret)) return apiError(response, 401, "authentication_error", "No Console API key is configured for shared agents.");
    const headers = {};
    for (const [name, value] of Object.entries(request.headers)) if (FORWARD.test(name) && typeof value === "string" && !/[\r\n]/.test(value)) headers[name] = value;
    // A subscription beta would make the upstream expect an OAuth token instead of the key.
    const betas = String(headers["anthropic-beta"] || "").split(",").map((item) => item.trim()).filter((item) => item && !item.startsWith("oauth-"));
    if (betas.length) headers["anthropic-beta"] = betas.join(","); else delete headers["anthropic-beta"];
    headers["x-api-key"] = secret;
    if (Number.isFinite(length)) headers["content-length"] = String(length);
    const upstream = new URL(`${url.pathname}${url.search}`, this.upstreams[grant.engine]);
    grant.active += 1;
    try {
      await new Promise((resolve) => {
        let received = 0;
        const client = (upstream.protocol === "https:" ? https : http).request(upstream, { method: request.method, headers, agent: this.agent }, (reply) => {
          // A redirect would send the request and its key elsewhere: never followed, never relayed.
          if (reply.statusCode >= 300 && reply.statusCode < 400) { reply.resume(); apiError(response, 502, "api_error", "Upstream redirect refused."); return resolve(); }
          const out = {};
          for (const [name, value] of Object.entries(reply.headers)) if (!DROP_RESPONSE.has(name)) out[name] = value;
          response.writeHead(reply.statusCode || 502, out);
          reply.pipe(response);
          reply.on("end", resolve);
          reply.on("error", () => { response.destroy(); resolve(); });
        });
        client.on("error", () => { apiError(response, 502, "api_error", "Upstream unreachable."); resolve(); });
        response.on("close", () => { client.destroy(); resolve(); });
        request.on("data", (chunk) => {
          received += chunk.length;
          if (received > this.maxBody) { client.destroy(); apiError(response, 413, "request_too_large", "Request too large."); request.unpipe(client); request.resume(); resolve(); }
        });
        request.pipe(client);
      });
    } finally { grant.active = Math.max(0, grant.active - 1); }
  }
}
