// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Client side of the Noyau Connect end-to-end channel: one encrypted WebSocket through the relay, carrying HTTP requests and
// WebSockets multiplexed with the tunnel's own frame format. Used by the mobile app (WebView) and the desktop app (Electron main).
import { CREDIT_STEP, FRAME, MAX_CHUNK, STREAM_WINDOW, creditPayload, creditValue, decodeFrame, encodeFrame, forwardableHeaders, frameJson } from "./noyau-home-protocol.js";
import { E2E_PATH, E2eError, createClientHello, finishClientHandshake } from "./noyau-home-e2e.js";

const NULL_BODY = new Set([101, 204, 205, 304]);
const MAX_REQUEST_BYTES = 100 * 1024 * 1024;
const decoder = new TextDecoder();
const STATES = Object.freeze({ CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });

const toBytes = (data) => (data instanceof Uint8Array ? data : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data));
async function messageBytes(data) {
  if (typeof data === "string") return null;
  if (typeof Blob !== "undefined" && data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  return toBytes(data);
}
function makeEvent(type, fields = {}) {
  let event;
  if (type === "message" && typeof MessageEvent === "function") return new MessageEvent("message", fields);
  if (type === "close" && typeof CloseEvent === "function") return new CloseEvent("close", fields);
  event = new Event(type);
  for (const [key, value] of Object.entries(fields)) Object.defineProperty(event, key, { value, enumerable: true });
  return event;
}

// Host-only cookie jar: the channel replaces the WebView or Chromium cookie store for the instance's address.
export class CookieJar {
  /** @param {{ load?: () => any, save?: (cookies: any[]) => void }} [storage] */
  constructor({ load = () => null, save = () => {} } = {}) {
    this.save = save; this.cookies = new Map();
    let stored = null;
    try { stored = load(); } catch { stored = null; }
    for (const cookie of Array.isArray(stored) ? stored : []) if (cookie?.name) this.cookies.set(cookie.name, cookie);
  }
  prune(now = Date.now()) { for (const [name, cookie] of this.cookies) if (cookie.expires && cookie.expires <= now) this.cookies.delete(name); }
  header(pathname = "/") {
    this.prune();
    const pairs = [];
    for (const cookie of this.cookies.values()) if (pathname === cookie.path || pathname.startsWith(cookie.path.endsWith("/") ? cookie.path : `${cookie.path}/`) || cookie.path === "/") pairs.push(`${cookie.name}=${cookie.value}`);
    return pairs.join("; ");
  }
  store(values, now = Date.now()) {
    let changed = false;
    for (const line of values) {
      const [pair, ...attributes] = String(line).split(";");
      const index = pair.indexOf("=");
      if (index < 1) continue;
      const name = pair.slice(0, index).trim(); const value = pair.slice(index + 1).trim();
      let maxAge = null; let expiresAt = null; let path = "/";
      for (const attribute of attributes) {
        const [rawKey, ...rest] = attribute.split("="); const key = rawKey.trim().toLowerCase(); const text = rest.join("=").trim();
        if (key === "max-age" && /^-?\d+$/.test(text)) maxAge = now + Number(text) * 1000;
        else if (key === "expires") { const time = Date.parse(text); if (Number.isFinite(time)) expiresAt = time; }
        else if (key === "path" && text.startsWith("/")) path = text;
      }
      // Max-Age wins over Expires (RFC 6265); session cookies keep expires = 0.
      const expires = maxAge ?? expiresAt;
      if (expires !== null && expires <= now) this.cookies.delete(name);
      else this.cookies.set(name, { name, value, path, expires: expires || 0 });
      changed = true;
    }
    if (changed) { try { this.save([...this.cookies.values()]); } catch { /* persistence is best effort */ } }
  }
}

// WebSocket-compatible object carried inside the channel. Created CONNECTING; the channel attaches it once ready.
class E2eSocket extends EventTarget {
  constructor(url, protocols) {
    super();
    this.url = String(url);
    /** @type {number} */
    this.readyState = STATES.CONNECTING;
    this.protocol = "";
    this.extensions = "";
    this.binaryType = "blob";
    this.bufferedAmount = 0;
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    this.onerror = null;
    this.requested = [].concat(protocols || []).map(String);
    this.channel = null; this.stream = 0; this.chain = Promise.resolve();
  }
  emit(type, fields) {
    const event = makeEvent(type, fields);
    this.dispatchEvent(event);
    try { this[`on${type}`]?.call(this, event); } catch (error) { setTimeout(() => { throw error; }); }
  }
  opened(protocol) { if (this.readyState !== STATES.CONNECTING) return; this.readyState = STATES.OPEN; this.protocol = protocol || ""; this.emit("open"); }
  received(type, payload) {
    if (this.readyState !== STATES.OPEN) return;
    if (type === FRAME.WS_TEXT) return this.emit("message", { data: decoder.decode(payload) });
    const bytes = payload.slice();
    this.emit("message", { data: this.binaryType === "arraybuffer" ? bytes.buffer : new Blob([bytes]) });
  }
  finished(code = 1006, reason = "", error = false) {
    if (this.readyState === STATES.CLOSED) return;
    this.readyState = STATES.CLOSED;
    if (error) this.emit("error");
    this.emit("close", { code, reason, wasClean: !error && code !== 1006 });
  }
  send(data) {
    if (this.readyState === STATES.CONNECTING) throw new Error("WebSocket is still connecting.");
    if (this.readyState !== STATES.OPEN) return;
    this.chain = this.chain.then(async () => {
      const bytes = await messageBytes(data);
      if (this.readyState !== STATES.OPEN) return;
      await this.channel.sendFrame(bytes ? FRAME.WS_BINARY : FRAME.WS_TEXT, this.stream, bytes || String(data));
    }).catch(() => {});
  }
  close(code = 1000, reason = "") {
    if (this.readyState >= STATES.CLOSING) return;
    const wasConnecting = this.readyState === STATES.CONNECTING;
    this.readyState = STATES.CLOSING;
    if (this.channel && this.stream && !wasConnecting) this.channel.sendFrame(FRAME.WS_CLOSE, this.stream, { code, reason: String(reason).slice(0, 120) }).catch(() => {});
    if (this.channel && this.stream && wasConnecting) this.channel.sendFrame(FRAME.RESET, this.stream, "cancel").catch(() => {});
    this.channel?.sockets.delete(this.stream);
    setTimeout(() => this.finished(code, reason), 0);
  }
}
for (const [name, value] of Object.entries(STATES)) { E2eSocket[name] = value; E2eSocket.prototype[name] = value; }

class E2eChannel {
  // origin: https://<instance>, the address the app talks to; the WebSocket goes to the same host through the relay.
  // appOrigin: the Origin the app's sockets present inside the channel (no ambient browser credentials ever reach it).
  constructor({ origin, WebSocketImpl = globalThis.WebSocket, pinnedKey = "", jar = null, decorate = (headers) => headers, timeoutMs = 15000, appOrigin = "" }) {
    this.origin = new URL(origin).origin;
    this.WebSocketImpl = WebSocketImpl;
    this.pinnedKey = pinnedKey;
    this.jar = jar;
    this.decorate = decorate;
    this.timeoutMs = timeoutMs;
    this.appOrigin = appOrigin;
    this.streams = new Map(); this.sockets = new Map(); this.next = 1;
    this.socket = null; this.session = null; this.closed = false; this.onclose = null;
  }

  get open() { return Boolean(this.session) && !this.closed && this.socket?.readyState === 1; }

  connect() {
    return new Promise((resolve, reject) => {
      if (!this.WebSocketImpl) { reject(new E2eError("unsupported", "WebSocket unavailable.")); return; }
      const url = `${this.origin.replace(/^http/, "ws")}${E2E_PATH}`;
      let socket;
      try { socket = new this.WebSocketImpl(url); } catch (error) { reject(new E2eError("unavailable", error.message)); return; }
      socket.binaryType = "arraybuffer";
      this.socket = socket;
      let state = null; let settled = false;
      const done = (error, value) => {
        if (settled) return; settled = true; clearTimeout(timer);
        if (error) { this.shutdown(error); try { socket.close(); } catch { /* already closed */ } reject(error); } else resolve(value);
      };
      const timer = setTimeout(() => done(new E2eError("timeout", "Encrypted channel handshake timed out.")), this.timeoutMs);
      socket.addEventListener("open", async () => {
        try { const start = await createClientHello(); state = start.state; socket.send(start.hello); } catch (error) { done(error instanceof E2eError ? error : new E2eError("unsupported", error.message)); }
      });
      socket.addEventListener("message", async (event) => {
        if (typeof event.data === "string") { done(new E2eError("protocol", "Unexpected text message.")); return; }
        const data = toBytes(event.data instanceof ArrayBuffer || ArrayBuffer.isView(event.data) ? event.data : await event.data.arrayBuffer());
        if (!this.session) {
          if (!state) { done(new E2eError("protocol", "Reply before hello.")); return; }
          try {
            const result = await finishClientHandshake(state, data, { pinnedKey: this.pinnedKey });
            this.session = result.session; state = null;
            done(null, { identity: result.identity, fingerprint: result.fingerprint });
          } catch (error) { done(error instanceof E2eError ? error : new E2eError("protocol", error.message)); }
          return;
        }
        this.session.open(data).then((plain) => this.dispatch(decodeFrame(plain))).catch((error) => this.shutdown(error));
      });
      socket.addEventListener("error", () => done(new E2eError("unavailable", "Encrypted channel refused.")));
      socket.addEventListener("close", (event) => {
        done(new E2eError("unavailable", `Encrypted channel closed (${event.code || 1006}).`));
        this.shutdown(new E2eError("closed", "Encrypted channel closed."));
      });
    });
  }

  sendFrame(type, stream, payload) {
    if (!this.open) return Promise.reject(new E2eError("closed", "Encrypted channel closed."));
    return this.session.seal(encodeFrame(type, stream, payload)).then((record) => { if (this.socket?.readyState === 1) this.socket.send(record); });
  }

  shutdown(error) {
    if (this.closed) return;
    this.closed = true;
    this.session?.close();
    for (const stream of this.streams.values()) stream.fail(error);
    this.streams.clear();
    for (const socket of this.sockets.values()) socket.finished(1006, "", true);
    this.sockets.clear();
    try { if (this.socket && this.socket.readyState < 2) this.socket.close(1000); } catch { /* already closed */ }
    this.onclose?.(error);
  }
  close() { this.shutdown(new E2eError("closed", "Encrypted channel closed.")); }

  headersFor(request, url) {
    const headers = forwardableHeaders(request.headers ? request.headers.entries() : []).filter(([key]) => key !== "cookie");
    const cookie = request.credentials !== "omit" ? this.jar?.header(url.pathname) : "";
    if (cookie) headers.push(["cookie", cookie]);
    return this.decorate(headers);
  }

  async fetch(input, init = {}) {
    const request = input instanceof Request && !Object.keys(init).length ? input : new Request(input instanceof Request ? input : new URL(String(input instanceof URL ? input.href : input), this.origin).href, init);
    const url = new URL(request.url);
    if (url.origin !== this.origin) throw new TypeError("Cross-origin request on the encrypted channel.");
    const method = request.method.toUpperCase();
    let body = ["GET", "HEAD"].includes(method) ? null : new Uint8Array(await request.arrayBuffer());
    if (body && !body.byteLength) body = null;
    if (body && body.byteLength > MAX_REQUEST_BYTES) throw new TypeError("Request body too large for Noyau Connect.");
    if (request.signal?.aborted) throw request.signal.reason || new DOMException("Aborted", "AbortError");
    if (!this.open) throw new E2eError("closed", "Encrypted channel closed.");
    const id = this.next++;
    let resolveHead; let rejectHead;
    const head = new Promise((resolve, reject) => { resolveHead = resolve; rejectHead = reject; });
    head.catch(() => {}); // an abort while the request is still being sent: awaited below
    const stream = { credit: STREAM_WINDOW, creditWaiters: [], queue: [], ended: false, error: null, waiter: null, consumed: 0, controller: null,
      head: resolveHead,
      fail: (error) => { stream.error = error; rejectHead(error); stream.wake(); for (const wake of stream.creditWaiters.splice(0)) wake(); },
      wake: () => { const waiter = stream.waiter; stream.waiter = null; waiter?.(); } };
    this.streams.set(id, stream);
    const abort = () => { if (!this.streams.has(id)) return; this.streams.delete(id); this.sendFrame(FRAME.RESET, id, "abort").catch(() => {}); stream.fail(request.signal.reason || new DOMException("Aborted", "AbortError")); };
    request.signal?.addEventListener("abort", abort, { once: true });
    await this.sendFrame(FRAME.REQ_HEAD, id, { method, path: `${url.pathname}${url.search}`, headers: this.headersFor(request, url) });
    if (body) {
      for (let offset = 0; offset < body.byteLength; offset += MAX_CHUNK) {
        const chunk = body.subarray(offset, offset + MAX_CHUNK);
        while (stream.credit < chunk.byteLength && !stream.error) await new Promise((resolve) => stream.creditWaiters.push(resolve));
        if (stream.error) break;
        stream.credit -= chunk.byteLength;
        await this.sendFrame(FRAME.REQ_BODY, id, chunk);
      }
    }
    if (!stream.error) await this.sendFrame(FRAME.REQ_END, id);
    const { status, headers: list } = await head;
    const headers = new Headers(); const cookies = [];
    for (const [key, value] of Array.isArray(list) ? list : []) {
      const name = String(key).toLowerCase();
      if (name === "set-cookie") { cookies.push(String(value)); continue; }
      if (["content-length", "content-encoding", "transfer-encoding", "connection"].includes(name)) continue;
      try { headers.append(name, String(value)); } catch { /* invalid header dropped */ }
    }
    if (cookies.length) this.jar?.store(cookies);
    const code = Number(status) >= 200 && Number(status) <= 599 ? Number(status) : 502;
    if (NULL_BODY.has(code) || method === "HEAD") { stream.discard = true; return new Response(null, { status: code, headers }); }
    const readable = new ReadableStream({
      pull: async (controller) => {
        for (;;) {
          if (stream.queue.length) {
            const chunk = stream.queue.shift();
            controller.enqueue(chunk);
            stream.consumed += chunk.byteLength;
            if (stream.consumed >= CREDIT_STEP && this.streams.has(id)) { this.sendFrame(FRAME.CREDIT, id, creditPayload(stream.consumed)).catch(() => {}); stream.consumed = 0; }
            return;
          }
          if (stream.error) { controller.error(stream.error); return; }
          if (stream.ended) { controller.close(); request.signal?.removeEventListener("abort", abort); return; }
          await new Promise((resolve) => { stream.waiter = resolve; });
        }
      },
      cancel: () => { if (this.streams.delete(id)) this.sendFrame(FRAME.RESET, id, "cancel").catch(() => {}); },
    }, { highWaterMark: 0 });
    return new Response(readable, { status: code, headers });
  }

  // Attaches a socket created by E2eSocket; path keeps the query (tickets) but never leaves the channel.
  attach(socket, path) {
    if (!this.open) { socket.finished(1006, "", true); return; }
    const id = this.next++;
    socket.channel = this; socket.stream = id;
    this.sockets.set(id, socket);
    const url = new URL(path, this.origin);
    const headers = this.headersFor({ headers: null, credentials: "include" }, url);
    if (socket.requested.length) headers.push(["sec-websocket-protocol", socket.requested.join(", ")]);
    if (this.appOrigin && !headers.some(([key]) => key === "origin")) headers.push(["origin", this.appOrigin]);
    this.sendFrame(FRAME.WS_OPEN, id, { path: `${url.pathname}${url.search}`, headers }).catch(() => { this.sockets.delete(id); socket.finished(1006, "", true); });
  }

  dispatch({ type, stream: id, payload }) {
    const stream = this.streams.get(id);
    switch (type) {
      case FRAME.RES_HEAD: stream?.head(frameJson(payload)); return;
      case FRAME.RES_BODY:
        if (!stream || stream.discard) return;
        stream.queue.push(payload.slice()); stream.wake(); return;
      case FRAME.RES_END: if (stream) { stream.ended = true; stream.wake(); this.streams.delete(id); } return;
      case FRAME.CREDIT:
        if (stream) { stream.credit = Math.min(STREAM_WINDOW, stream.credit + creditValue(payload)); for (const wake of stream.creditWaiters.splice(0)) wake(); }
        return;
      case FRAME.RESET:
        if (stream) { this.streams.delete(id); stream.fail(new TypeError("Request reset by the instance.")); }
        if (this.sockets.has(id)) { const socket = this.sockets.get(id); this.sockets.delete(id); socket.finished(1006, "", true); }
        return;
      case FRAME.WS_ACCEPT: {
        const socket = this.sockets.get(id); if (!socket) return;
        const accepted = frameJson(payload);
        if (Number(accepted.status) === 101) socket.opened(accepted.protocol);
        else { this.sockets.delete(id); socket.finished(1006, "", true); }
        return;
      }
      case FRAME.WS_TEXT: case FRAME.WS_BINARY: this.sockets.get(id)?.received(type, payload); return;
      case FRAME.WS_CLOSE: {
        const socket = this.sockets.get(id); if (!socket) return;
        this.sockets.delete(id);
        const { code = 1000, reason = "" } = frameJson(payload);
        socket.finished(Number(code) || 1000, String(reason));
        return;
      }
      default: return;
    }
  }
}

// Reconnecting client for one instance. pins: { get() -> base64url key or "", set(key) } ; first successful key is pinned (TOFU)
// unless one was pinned from the instance's QR code. onState receives { status: "e2e" | "connecting" | "error", code, fingerprint }.
export class E2eClient {
  constructor({ origin, WebSocketImpl = globalThis.WebSocket, pins, jar = null, decorate, timeoutMs = 15000, appOrigin = "", onState = () => {} }) {
    this.origin = new URL(origin).origin;
    this.WebSocketImpl = WebSocketImpl;
    this.pins = pins;
    this.jar = jar;
    this.decorate = decorate;
    this.timeoutMs = timeoutMs;
    this.appOrigin = appOrigin;
    this.onState = /** @type {(state: any) => void} */ (onState);
    this.current = null; this.pending = null; this.state = { status: "idle", code: "", fingerprint: "" };
  }
  setState(state) { this.state = { ...this.state, ...state }; try { this.onState(this.state); } catch { /* listener errors stay local */ } }

  channel() {
    if (this.current?.open) return Promise.resolve(this.current);
    if (this.pending) return this.pending;
    const channel = new E2eChannel({ origin: this.origin, WebSocketImpl: this.WebSocketImpl, pinnedKey: this.pins.get() || "", jar: this.jar, decorate: this.decorate, timeoutMs: this.timeoutMs, appOrigin: this.appOrigin });
    this.setState({ status: "connecting" });
    this.pending = channel.connect().then(({ identity, fingerprint }) => {
      const firstUse = !this.pins.get();
      if (firstUse) this.pins.set(identity);
      this.current = channel;
      channel.onclose = () => { if (this.current === channel) { this.current = null; } };
      this.setState({ status: "e2e", code: "", fingerprint, identity, firstUse });
      return channel;
    }, (error) => {
      this.setState({ status: "error", code: error.code || "unavailable", message: error.message, presentedKey: error.presentedKey || "" });
      throw error;
    }).finally(() => { this.pending = null; });
    return this.pending;
  }

  async fetch(input, init) { return (await this.channel()).fetch(input, init); }

  openSocket(url, protocols) {
    const socket = new E2eSocket(url, protocols);
    const target = new URL(String(url).replace(/^ws/, "http"), this.origin);
    this.channel().then((channel) => { if (socket.readyState === STATES.CONNECTING) channel.attach(socket, `${target.pathname}${target.search}`); }, () => socket.finished(1006, "", true));
    return socket;
  }

  close() { this.current?.close(); this.current = null; }
}
