// SPDX-License-Identifier: AGPL-3.0-only
// Noyau Connect on the instance side: Ed25519 identity, account pairing, outbound tunnel to the relay (no open port).
// Subdomain visitors arrive through the tunnel and are replayed as HTTP on the loopback, recognized by the tunnel's own connection or startup secret.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import WebSocket from "ws";
import { CLOSE, CREDIT_STEP, FRAME, MAX_CHUNK, PROTOCOL_VERSION, STREAM_WINDOW, creditPayload, creditValue, decodeFrame, encodeFrame, forwardableHeaders, frameJson, signedMessage } from "../../packages/shared/noyau-home-protocol.js";
import { isE2ePath } from "../../packages/shared/noyau-home-e2e.js";
import { E2eEndpoint, MAX_E2E_CHANNELS } from "./noyau-home-e2e.js";
import { writeJsonAtomic } from "./json-file.js";
import { swallow } from "./observability.js";

// Same format as keyFingerprint (shared), computed from our own key: the relay's copy is not what the phone compares against.
export const localFingerprint = (publicKey) => crypto.createHash("sha256").update(Buffer.from(String(publicKey), "base64url")).digest("hex").slice(0, 16).toUpperCase().match(/.{4}/g).join(" ");

export const DEFAULT_RELAY = "https://relay.getnoyau.com";
export const RELAY_HEADER = "x-noyau-home-relay";
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const STATE_VERSION = 1;
const nonce = () => crypto.randomBytes(18).toString("base64url");
const RESPONSE_SKIP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection"]);

export class NoyauHome {
  constructor({ dataDir, relayUrl = process.env.NOYAU_HOME_RELAY || DEFAULT_RELAY, localPort, localHost = "127.0.0.1", name = "Noyau", fetchImpl = fetch, log = console, onChange = () => {}, WebSocketImpl = WebSocket }) {
    Object.assign(this, { dir: path.join(dataDir, "noyau-home"), relayUrl: String(relayUrl).replace(/\/+$/, ""), localPort, localHost, defaultName: name, fetchImpl, log, onChange, WebSocketImpl });
    // Two proofs that a request was relayed, either is enough: the local port of a connection the tunnel opened, and a secret
    // of this startup that only the tunnel adds. A visitor who gives up closes the connection, and its port is forgotten
    // before the server reads the request: the secret still arrives with it.
    this.tunnelPorts = new Set();
    this.relaySecret = crypto.randomBytes(32).toString("base64url");
    this.judged = new WeakMap();
    this.tunnelAgent = new http.Agent({ keepAlive: true });
    this.tunnelAgent.createConnection = (options) => this.connectLocal(options);
    this.state = { version: STATE_VERSION, enabled: false };
    this.connection = { phase: "off", error: "", connectedAt: null, push: { ios: false, android: false } };
    this.streams = new Map(); this.sockets = new Map(); this.pushWaits = new Map();
    this.socket = null; this.retry = null; this.attempt = 0; this.pollTimer = null; this.closed = false;
  }

  async load() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    try { this.state = { ...this.state, ...JSON.parse(await fs.readFile(path.join(this.dir, "state.json"), "utf8")) }; } catch (error) { if (error.code !== "ENOENT") this.log.warn?.("[noyau-home] unreadable state", error.message); }
    await this.identity();
    if (this.state.pairing && !this.state.instanceId) this.schedulePoll(1000);
    if (this.state.enabled && this.state.instanceId) this.connect();
  }

  async save() {
    await writeJsonAtomic(path.join(this.dir, "state.json"), this.state, { newline: false });
    this.onChange(this.status());
  }

  // The private key never leaves the machine; the relay only knows the public key.
  async identity(regenerate = false) {
    const file = path.join(this.dir, "identity.json");
    if (!regenerate && this.key) return this.key;
    if (!regenerate) {
      try { const stored = JSON.parse(await fs.readFile(file, "utf8")); this.key = { publicKey: stored.publicKey, privateKey: crypto.createPrivateKey(stored.privateKey) }; return this.key; } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    return this.saveIdentity(this.newKey());
  }
  newKey() {
    const pair = crypto.generateKeyPairSync("ed25519");
    return { publicKey: pair.publicKey.export({ format: "jwk" }).x, privateKey: pair.privateKey };
  }
  async saveIdentity(key) {
    const file = path.join(this.dir, "identity.json");
    this.key = key;
    await writeJsonAtomic(file, { publicKey: key.publicKey, privateKey: key.privateKey.export({ format: "pem", type: "pkcs8" }), createdAt: new Date().toISOString() }, { space: 0, newline: false });
    await fs.chmod(file, 0o600);
    return key;
  }
  sign(message, key = this.key) { return crypto.sign(null, Buffer.from(message), key.privateKey).toString("base64url"); }

  publicHost() { try { return this.state.url ? new URL(this.state.url).host.toLowerCase() : ""; } catch { return ""; } }
  /** Connection from the tunnel to the local server, known by its port before the first byte leaves. */
  connectLocal(options) {
    const socket = net.connect({ ...options, path: undefined });
    let port = null;
    socket.once("connect", () => { port = socket.localPort; this.tunnelPorts.add(port); });
    socket.once("close", () => { if (port !== null) this.tunnelPorts.delete(port); });
    return socket;
  }

  /** Judged once, at the first question: the secret is then removed, so no route, plugin or log ever sees it. */
  isRelayed(req) {
    if (this.judged.has(req)) return this.judged.get(req);
    const given = Buffer.from(String(req.headers[RELAY_HEADER] || "")); const secret = Buffer.from(this.relaySecret);
    delete req.headers[RELAY_HEADER];
    const isSecret = given.length === secret.length && crypto.timingSafeEqual(given, secret);
    const isRelayed = LOOPBACK.has(req.socket?.remoteAddress || "") && (isSecret || this.tunnelPorts.has(req.socket.remotePort));
    this.judged.set(req, isRelayed);
    return isRelayed;
  }

  status() {
    const paired = Boolean(this.state.instanceId);
    const phase = !paired ? (this.state.pairing && this.state.pairing.expiresAt > Date.now() ? "pairing" : "unpaired") : !this.state.enabled ? "off" : this.connection.phase;
    return {
      relay: this.relayUrl, paired, enabled: Boolean(this.state.enabled), phase, error: this.connection.error || "",
      url: this.state.url || "", name: this.state.name || this.defaultName, instanceId: this.state.instanceId || "", pairedAt: this.state.pairedAt || null,
      fingerprint: paired && this.key?.publicKey ? localFingerprint(this.key.publicKey) : this.state.fingerprint || "", publicKey: paired ? this.key?.publicKey || "" : "", e2e: true, connectedAt: this.connection.connectedAt, push: this.connection.phase === "online" ? this.connection.push : { ios: false, android: false },
      entitlement: this.connection.phase === "online" ? (this.connection.entitlement || null) : null,
      pairing: !paired && this.state.pairing && this.state.pairing.expiresAt > Date.now() ? { code: this.state.pairing.code, approveUrl: this.state.pairing.approveUrl, expiresAt: this.state.pairing.expiresAt, fingerprint: this.state.pairing.fingerprint } : null,
    };
  }

  async request(pathname, body) {
    let response;
    try { response = await this.fetchImpl(`${this.relayUrl}${pathname}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) }); } catch (error) { throw Object.assign(new Error(`Noyau Connect injoignable (${error.cause?.code || error.message}).`), { status: 502 }); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(result.error || `Noyau Connect: error ${response.status}.`), { status: response.status === 429 ? 429 : 502, code: result.code });
    return result;
  }

  async startPairing(name) {
    if (this.state.instanceId) throw Object.assign(new Error("Noyau Connect is already paired: unpair first."), { status: 409 });
    const label = String(name || this.defaultName).replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60) || "Noyau";
    // New key at each pairing: a machine removed from an account never reuses its old identity.
    // It replaces the current one only once the relay accepted it: until then a code already on screen stays valid.
    const key = this.newKey(); const { publicKey } = key;
    const timestamp = Date.now(); const value = nonce();
    const result = await this.request("/v1/pairings", { publicKey, name: label, timestamp, nonce: value, signature: this.sign(signedMessage.pairStart({ publicKey, name: label, timestamp, nonce: value }), key) });
    // The previous code was approved while this one was being asked for: that pairing stands.
    if (this.state.instanceId) return this.status();
    this.state = { version: STATE_VERSION, enabled: false, name: label, pairing: { id: result.pairingId, code: result.code, approveUrl: result.approveUrl, expiresAt: result.expiresAt, fingerprint: result.fingerprint } };
    await this.saveIdentity(key);
    await this.save();
    this.schedulePoll(2000);
    return this.status();
  }

  schedulePoll(delay = 3000) {
    clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => this.poll().catch((error) => { this.connection.error = error.message; this.schedulePoll(10000); }), delay);
    this.pollTimer.unref?.();
  }

  async poll() {
    const pairing = this.state.pairing;
    if (!pairing || this.state.instanceId || this.closed) return this.status();
    if (pairing.expiresAt < Date.now()) { this.state.pairing = null; await this.save(); return this.status(); }
    const timestamp = Date.now(); const value = nonce();
    const result = await this.request(`/v1/pairings/${pairing.id}/poll`, { timestamp, nonce: value, signature: this.sign(signedMessage.pairPoll({ pairingId: pairing.id, timestamp, nonce: value })) });
    // Answer about a code that a newer one replaced meanwhile.
    if (this.state.pairing?.id !== pairing.id) return this.status();
    if (result.status === "approved") {
      this.state = { version: STATE_VERSION, enabled: true, name: result.name || this.state.name, instanceId: result.instanceId, subdomain: result.subdomain, url: result.url, pairedAt: new Date().toISOString(), fingerprint: pairing.fingerprint, pairing: null };
      this.connection.error = "";
      await this.save();
      this.connect();
    } else if (result.status === "expired") { this.state.pairing = null; await this.save(); } else this.schedulePoll(3000);
    return this.status();
  }

  async cancelPairing() { clearTimeout(this.pollTimer); if (!this.state.instanceId) { this.state.pairing = null; await this.save(); } return this.status(); }

  async setEnabled(enabled) {
    if (!this.state.instanceId) throw Object.assign(new Error("Pair this machine to a Noyau Connect account first."), { status: 409 });
    this.state.enabled = Boolean(enabled); this.connection.error = "";
    await this.save();
    if (this.state.enabled) { this.attempt = 0; this.connect(); } else this.disconnect("off");
    return this.status();
  }

  async unpair() {
    if (this.state.instanceId) {
      const pathname = "/v1/instance/unpair"; const body = "{}"; const timestamp = Date.now(); const value = nonce();
      const bodyHash = crypto.createHash("sha256").update(body).digest("hex");
      const signature = this.sign(signedMessage.request({ method: "POST", path: pathname, instanceId: this.state.instanceId, timestamp, nonce: value, bodyHash }));
      // Best effort: even offline, the machine forgets its pairing; the account can also remove it from its page.
      await this.fetchImpl(`${this.relayUrl}${pathname}`, { method: "POST", headers: { "content-type": "application/json", "x-nh-instance": this.state.instanceId, "x-nh-ts": String(timestamp), "x-nh-nonce": value, "x-nh-sig": signature }, body, signal: AbortSignal.timeout(10000) }).catch(() => null);
    }
    this.disconnect("off");
    clearTimeout(this.pollTimer);
    this.state = { version: STATE_VERSION, enabled: false };
    await this.identity(true);
    await this.save();
    return this.status();
  }

  setPhase(phase, error = "") { this.connection.phase = phase; this.connection.error = error; this.onChange(this.status()); }

  connect() {
    if (this.closed || !this.state.instanceId || !this.state.enabled) return;
    clearTimeout(this.retry);
    if (this.socket) return;
    const timestamp = Date.now(); const value = nonce(); const instanceId = this.state.instanceId;
    const url = `${this.relayUrl.replace(/^http/, "ws")}/v1/tunnel`;
    this.setPhase(this.connection.phase === "online" ? "online" : "connecting", this.connection.error);
    const socket = new this.WebSocketImpl(url, { headers: { "x-nh-instance": instanceId, "x-nh-ts": String(timestamp), "x-nh-nonce": value, "x-nh-sig": this.sign(signedMessage.tunnel({ instanceId, timestamp, nonce: value })), "x-nh-version": String(PROTOCOL_VERSION) }, maxPayload: 2 * 1024 * 1024, handshakeTimeout: 20000 });
    this.socket = socket;
    let refused = null;
    socket.on("unexpected-response", (_request, response) => {
      let text = ""; response.on("data", (chunk) => { if (text.length < 2000) text += chunk; });
      response.on("end", () => { let message = ""; try { message = JSON.parse(text).error; } catch { message = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200); } refused = { status: response.statusCode, message }; socket.terminate(); });
    });
    socket.on("open", () => { this.attempt = 0; this.lastPong = Date.now(); this.heartbeat(); });
    socket.on("message", (data, isBinary) => {
      if (!isBinary) return this.control(data.toString());
      try { this.frame(decodeFrame(data)); } catch (error) { this.log.warn?.("[noyau-home] frame refused", error.message); }
    });
    socket.on("error", (error) => { if (!refused) this.connection.error = `Relais injoignable (${error.code || error.message}).`; });
    socket.on("close", (rawCode) => {
      const code = this.byeCode || rawCode; this.byeCode = null;
      clearInterval(this.beat);
      if (this.socket === socket) this.socket = null;
      this.dropAll();
      const status = refused?.status;
      if (code === CLOSE.REPLACED) return this.setPhase("offline", "Une autre connexion de cette machine a pris la place.");
      if (!this.state.enabled || this.closed) return this.setPhase("off");
      if (code === CLOSE.REVOKED || status === 403) { this.setPhase("revoked", "This machine was removed from the Noyau Connect account. Unpair and pair it again."); return; }
      if (code === CLOSE.PAYMENT || status === 402) { this.setPhase("payment", "Abonnement Noyau Connect inactif : renouvelle-le depuis ton compte."); return this.reconnect(10 * 60_000); }
      if (code === CLOSE.QUOTA || status === 429) { this.setPhase("quota", refused?.message || "Quota Noyau Connect atteint."); return this.reconnect(30 * 60_000); }
      if (status === 426) { this.setPhase("error", refused.message || "Update Noyau to use Noyau Connect."); return; }
      if (status === 401) { this.setPhase("error", refused.message || "The relay refused this machine's identity."); return this.reconnect(5 * 60_000); }
      this.setPhase("offline", this.connection.error || (refused ? refused.message : "Connexion au relais perdue, nouvelle tentative…"));
      this.reconnect();
    });
  }

  reconnect(delay) {
    clearTimeout(this.retry);
    const wait = delay || Math.min(60_000, 1000 * 2 ** Math.min(this.attempt++, 6)) * (0.75 + Math.random() * 0.5);
    this.retry = setTimeout(() => this.connect(), wait);
    this.retry.unref?.();
  }

  heartbeat() {
    clearInterval(this.beat);
    this.beat = setInterval(() => {
      if (!this.socket || this.socket.readyState !== 1) return;
      if (Date.now() - this.lastPong > 75_000) { this.socket.terminate(); return; }
      this.socket.send("ping");
    }, 25_000);
    this.beat.unref?.();
  }

  disconnect(phase = "off") {
    clearTimeout(this.retry); clearInterval(this.beat);
    const socket = this.socket; this.socket = null;
    this.dropAll();
    if (socket) { try { socket.close(1000, "off"); } catch { socket.terminate(); } }
    this.connection.connectedAt = null;
    this.setPhase(phase);
  }

  close() { this.closed = true; clearTimeout(this.pollTimer); this.disconnect("off"); this.tunnelAgent.destroy(); }

  control(text) {
    if (text === "pong") { this.lastPong = Date.now(); return; }
    let message; try { message = JSON.parse(text); } catch { return; }
    this.lastPong = Date.now();
    if (message.t === "hello") {
      this.connection.push = { ios: Boolean(message.push?.ios), android: Boolean(message.push?.android) };
      this.connection.entitlement = message.entitlement || null;
      if (message.url && message.url !== this.state.url) { this.state.url = message.url; this.save().catch(swallow("noyau-home.save")); }
      this.connection.connectedAt = new Date().toISOString();
      this.setPhase("online");
    } else if (message.t === "bye") {
      // Closure announced by the relay: don't wait for the TCP handshake to end (up to 30 s with ws).
      this.byeCode = Number(message.code) || null; this.socket?.terminate();
    } else if (message.t === "push-result") {
      const wait = this.pushWaits.get(message.id); if (wait) { this.pushWaits.delete(message.id); wait(message); }
    }
  }

  send(type, stream, payload) { if (this.socket?.readyState === 1) this.socket.send(encodeFrame(type, stream, payload)); }

  dropAll() {
    for (const stream of this.streams.values()) { stream.request?.destroy(); stream.response?.destroy(); }
    this.streams.clear();
    for (const socket of this.sockets.values()) { try { socket.terminate(); } catch { /* closed */ } }
    this.sockets.clear();
    for (const wait of this.pushWaits.values()) wait({ results: [], error: "tunnel" });
    this.pushWaits.clear();
  }

  localHeaders(head) {
    const headers = {};
    for (const [key, value] of forwardableHeaders(head.headers || [])) headers[key] = headers[key] ? (key === "cookie" ? `${headers[key]}; ${value}` : `${headers[key]}, ${value}`) : value;
    headers.host = this.publicHost() || head.host;
    headers["x-forwarded-for"] = /^[0-9a-fA-F:.]{2,45}$/.test(String(head.ip || "")) ? head.ip : "0.0.0.0";
    headers["x-forwarded-proto"] = "https";
    headers[RELAY_HEADER] = this.relaySecret;
    return headers;
  }

  frame({ type, stream: id, payload }) {
    const stream = this.streams.get(id);
    switch (type) {
      case FRAME.REQ_HEAD: return this.openRequest(id, frameJson(payload));
      case FRAME.REQ_BODY:
        if (!stream?.request) return;
        stream.request.write(Buffer.from(payload), () => {
          stream.received += payload.byteLength;
          if (stream.received >= CREDIT_STEP) { this.send(FRAME.CREDIT, id, creditPayload(stream.received)); stream.received = 0; }
        });
        return;
      case FRAME.REQ_END: stream?.request?.end(); return;
      case FRAME.CREDIT:
        if (!stream) return;
        stream.credit = Math.min(STREAM_WINDOW, stream.credit + creditValue(payload));
        if (stream.credit >= MAX_CHUNK) stream.response?.resume();
        return;
      case FRAME.RESET:
        if (stream) { stream.request?.destroy(); stream.response?.destroy(); this.streams.delete(id); }
        this.sockets.get(id)?.terminate(); this.sockets.delete(id);
        return;
      case FRAME.WS_OPEN: return this.openSocket(id, frameJson(payload));
      case FRAME.WS_TEXT: this.sockets.get(id)?.send(Buffer.from(payload).toString("utf8")); return;
      case FRAME.WS_BINARY: this.sockets.get(id)?.send(Buffer.from(payload), { binary: true }); return;
      case FRAME.WS_CLOSE: {
        const socket = this.sockets.get(id); this.sockets.delete(id);
        if (socket) { const { code = 1000 } = frameJson(payload); try { socket.close(code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000); } catch { socket.terminate(); } }
        return;
      }
      default: return;
    }
  }

  openRequest(id, head) {
    const stream = { credit: STREAM_WINDOW, received: 0, request: null, response: null };
    this.streams.set(id, stream);
    const fail = () => { if (!this.streams.has(id)) return; this.streams.delete(id); this.send(FRAME.RESET, id, "local"); };
    const request = http.request({ host: this.localHost, port: this.localPort, method: head.method, path: String(head.path || "/").startsWith("/") ? head.path : "/", headers: this.localHeaders(head), agent: this.tunnelAgent });
    stream.request = request;
    request.on("error", fail);
    request.on("response", (response) => {
      stream.response = response;
      const headers = [];
      for (let index = 0; index < response.rawHeaders.length; index += 2) if (!RESPONSE_SKIP.has(response.rawHeaders[index].toLowerCase())) headers.push([response.rawHeaders[index], response.rawHeaders[index + 1]]);
      this.send(FRAME.RES_HEAD, id, { status: response.statusCode, headers });
      response.on("data", (chunk) => {
        for (let offset = 0; offset < chunk.length; offset += MAX_CHUNK) {
          const part = chunk.subarray(offset, offset + MAX_CHUNK);
          stream.credit -= part.length;
          this.send(FRAME.RES_BODY, id, part);
        }
        // The relay hasn't forwarded everything to the visitor yet: wait for its ack before reading further.
        if (stream.credit < MAX_CHUNK) response.pause();
      });
      response.on("end", () => { if (this.streams.get(id) === stream) { this.send(FRAME.RES_END, id); this.streams.delete(id); } });
      response.on("error", fail);
    });
  }

  openSocket(id, head) {
    if (isE2ePath(head.path)) return this.openE2e(id, head);
    const headers = this.localHeaders(head);
    const protocols = String(headers["sec-websocket-protocol"] || "").split(",").map((item) => item.trim()).filter(Boolean);
    delete headers["sec-websocket-protocol"];
    const socket = new WebSocket(`ws://${this.localHost}:${this.localPort}${String(head.path || "/").startsWith("/") ? head.path : "/"}`, protocols, { headers, maxPayload: 1024 * 1024, createConnection: (options) => this.connectLocal(options) });
    let accepted = false;
    socket.on("unexpected-response", (_request, response) => { this.send(FRAME.WS_ACCEPT, id, { status: response.statusCode }); response.resume(); socket.terminate(); });
    socket.on("open", () => { accepted = true; this.sockets.set(id, socket); this.send(FRAME.WS_ACCEPT, id, { status: 101, protocol: socket.protocol || "" }); });
    socket.on("message", (data, isBinary) => this.send(isBinary ? FRAME.WS_BINARY : FRAME.WS_TEXT, id, isBinary ? new Uint8Array(data) : data.toString()));
    socket.on("close", (code, reason) => { if (this.sockets.get(id) === socket) { this.sockets.delete(id); this.send(FRAME.WS_CLOSE, id, { code, reason: reason.toString().slice(0, 120) }); } });
    socket.on("error", () => { if (!accepted) this.send(FRAME.WS_ACCEPT, id, { status: 502 }); });
  }

  // End-to-end channel requested by the app: answered in-process, never replayed as a plain local WebSocket.
  openE2e(id, head) {
    const open = [...this.sockets.values()].filter((socket) => socket instanceof E2eEndpoint).length;
    if (open >= MAX_E2E_CHANNELS || this.sockets.has(id) || !this.key) { this.send(FRAME.WS_ACCEPT, id, { status: 503 }); return; }
    const endpoint = new E2eEndpoint({ home: this, id, head, onEnd: (ended) => { if (this.sockets.get(id) === ended) this.sockets.delete(id); } });
    this.sockets.set(id, endpoint);
    this.send(FRAME.WS_ACCEPT, id, { status: 101 });
  }

  // App notification relay: the APNs and FCM keys are Noyau Connect's, not the machine's.
  pushAvailable(platform) { return this.connection.phase === "online" && Boolean(this.connection.push?.[platform]); }
  push(devices, payload) {
    if (this.socket?.readyState !== 1) return Promise.reject(new Error("Noyau Connect offline."));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pushWaits.delete(id); reject(new Error("Noyau Connect: notification timed out.")); }, 20000);
      this.pushWaits.set(id, (message) => { clearTimeout(timer); if (message.error) reject(new Error(`Noyau Connect: notification refused (${message.error}).`)); else resolve(message.results || []); });
      this.socket.send(JSON.stringify({ t: "push", id, devices: devices.map(({ platform, token }) => ({ platform, token })), payload: { title: payload.title, body: payload.body, url: payload.url, sessionId: payload.sessionId, view: payload.view } }));
    });
  }
}
