// SPDX-License-Identifier: AGPL-3.0-only
// Instance side of the Noyau Connect end-to-end channel. The relay opens an ordinary tunnelled WebSocket on E2E_PATH; this
// endpoint answers the handshake with the instance's Ed25519 identity, then replays the multiplexed requests and WebSockets
// on the local loopback, exactly like relayed traffic, with an extra marker so routes know the relay could not read them.
import crypto from "node:crypto";
import http from "node:http";
import WebSocket from "ws";
import { CREDIT_STEP, FRAME, MAX_CHUNK, STREAM_WINDOW, creditPayload, creditValue, decodeFrame, encodeFrame, frameJson } from "../../packages/shared/noyau-home-protocol.js";
import { isE2ePath, respondToClientHello } from "../../packages/shared/noyau-home-e2e.js";

export const E2E_HEADER = "x-noyau-home-e2e";
export const MAX_E2E_CHANNELS = 32;
const MAX_STREAMS = 128;
const MAX_SOCKETS = 32;
// Bytes queued towards the relay before reading more from a local response.
const BACKLOG_LIMIT = 4 * 1024 * 1024;
const RESPONSE_SKIP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection"]);
const METHOD = /^[A-Z]{1,16}$/;
const localPath = (value) => (typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : null);

export class E2eEndpoint {
  // home: the NoyauHome instance (identity, tunnel, local address); id: tunnel stream of the outer WebSocket; head: its WS_OPEN.
  constructor({ home, id, head, onEnd = () => {} }) {
    Object.assign(this, { home, id, head, onEnd });
    this.session = null; this.handshaking = false; this.closed = false; this.pendingBytes = 0;
    this.streams = new Map(); this.sockets = new Map();
  }

  // Same surface as a `ws` socket in NoyauHome.sockets: send() is a message from the app, close()/terminate() end the channel.
  send(data) { if (typeof data === "string") { this.abort(); return; } this.receive(new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()); }
  close() { this.shutdown(); }
  terminate() { this.shutdown(); }

  receive(bytes) {
    if (this.closed) return;
    if (!this.session) {
      if (this.handshaking) { this.abort(); return; }
      this.handshaking = true;
      const { publicKey, privateKey } = this.home.key;
      respondToClientHello(bytes, { identityKey: publicKey, sign: (message) => crypto.sign(null, Buffer.from(message), privateKey) })
        .then(({ reply, session }) => { if (this.closed) return; this.session = session; this.raw(reply); })
        .catch(() => this.abort());
      return;
    }
    this.session.open(bytes).then((plain) => { if (!this.closed) this.dispatch(decodeFrame(plain)); }).catch(() => this.abort());
  }

  raw(bytes) { this.home.send(FRAME.WS_BINARY, this.id, bytes); }
  out(type, stream, payload) {
    if (this.closed || !this.session) return Promise.resolve();
    const plain = encodeFrame(type, stream, payload);
    this.pendingBytes += plain.byteLength;
    return this.session.seal(plain).then((record) => { if (!this.closed) this.raw(record); }).catch(() => this.abort()).finally(() => { this.pendingBytes -= plain.byteLength; });
  }
  backlog() { return this.pendingBytes + (this.home.socket?.bufferedAmount || 0); }

  abort() {
    if (this.closed) return;
    try { this.home.send(FRAME.WS_CLOSE, this.id, { code: 4400, reason: "e2e" }); } catch { /* tunnel closed */ }
    this.shutdown();
  }
  shutdown() {
    if (this.closed) return;
    this.closed = true;
    this.session?.close();
    for (const stream of this.streams.values()) { stream.request?.destroy(); stream.response?.destroy(); }
    this.streams.clear();
    for (const socket of this.sockets.values()) { try { socket.terminate(); } catch { /* closed */ } }
    this.sockets.clear();
    this.onEnd(this);
  }

  headers(inner) {
    // localHeaders filters the app's headers (hop-by-hop, x-noyau-home-*, x-forwarded-*).
    const headers = this.home.localHeaders({ headers: Array.isArray(inner) ? inner : [], ip: this.head.ip, host: this.head.host });
    headers[E2E_HEADER] = "1";
    return headers;
  }

  dispatch({ type, stream: id, payload }) {
    const stream = this.streams.get(id);
    switch (type) {
      case FRAME.REQ_HEAD: return this.openRequest(id, frameJson(payload));
      case FRAME.REQ_BODY:
        if (!stream?.request) return;
        stream.request.write(Buffer.from(payload), () => {
          stream.received += payload.byteLength;
          if (stream.received >= CREDIT_STEP) { this.out(FRAME.CREDIT, id, creditPayload(stream.received)); stream.received = 0; }
        });
        return;
      case FRAME.REQ_END: stream?.request?.end(); return;
      case FRAME.CREDIT:
        if (!stream) return;
        stream.credit = Math.min(STREAM_WINDOW, stream.credit + creditValue(payload));
        this.resume(stream);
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

  resume(stream) {
    if (!stream.response || !stream.response.isPaused()) return;
    if (stream.credit < MAX_CHUNK) return;
    if (this.backlog() > BACKLOG_LIMIT) { clearTimeout(stream.retry); stream.retry = setTimeout(() => this.resume(stream), 25); return; }
    stream.response.resume();
  }

  openRequest(id, head) {
    const path = localPath(head?.path); const method = String(head?.method || "");
    if (this.streams.has(id) || this.streams.size >= MAX_STREAMS || !path || !METHOD.test(method)) { this.out(FRAME.RESET, id, "refused"); return; }
    const stream = { credit: STREAM_WINDOW, received: 0, request: null, response: null, retry: null };
    this.streams.set(id, stream);
    const fail = () => { if (this.streams.get(id) !== stream) return; this.streams.delete(id); this.out(FRAME.RESET, id, "local"); };
    const request = http.request({ host: this.home.localHost, port: this.home.localPort, method, path, headers: this.headers(head.headers), agent: this.home.tunnelAgent });
    stream.request = request;
    request.on("error", fail);
    request.on("response", (response) => {
      stream.response = response;
      const headers = [];
      for (let index = 0; index < response.rawHeaders.length; index += 2) if (!RESPONSE_SKIP.has(response.rawHeaders[index].toLowerCase())) headers.push([response.rawHeaders[index], response.rawHeaders[index + 1]]);
      this.out(FRAME.RES_HEAD, id, { status: response.statusCode, headers });
      response.on("data", (chunk) => {
        for (let offset = 0; offset < chunk.length; offset += MAX_CHUNK) {
          const part = chunk.subarray(offset, offset + MAX_CHUNK);
          stream.credit -= part.length;
          this.out(FRAME.RES_BODY, id, part);
        }
        // Wait for the app's acknowledgement, and for the tunnel to drain, before reading more.
        if (stream.credit < MAX_CHUNK || this.backlog() > BACKLOG_LIMIT) { response.pause(); this.resume(stream); }
      });
      response.on("end", () => { clearTimeout(stream.retry); if (this.streams.get(id) === stream) { this.streams.delete(id); this.out(FRAME.RES_END, id); } });
      response.on("error", fail);
    });
  }

  openSocket(id, head) {
    const path = localPath(head?.path);
    if (this.sockets.has(id) || this.sockets.size >= MAX_SOCKETS || !path || isE2ePath(path)) { this.out(FRAME.WS_ACCEPT, id, { status: path ? 503 : 400 }); return; }
    const headers = this.headers(head.headers);
    const protocols = String(headers["sec-websocket-protocol"] || "").split(",").map((item) => item.trim()).filter(Boolean);
    delete headers["sec-websocket-protocol"];
    const socket = new WebSocket(`ws://${this.home.localHost}:${this.home.localPort}${path}`, protocols, { headers, maxPayload: 1024 * 1024, createConnection: (options) => this.home.connectLocal(options) });
    let accepted = false;
    socket.on("unexpected-response", (_request, response) => { this.out(FRAME.WS_ACCEPT, id, { status: response.statusCode }); response.resume(); socket.terminate(); });
    socket.on("open", () => {
      if (this.closed) { socket.terminate(); return; }
      accepted = true; this.sockets.set(id, socket); this.out(FRAME.WS_ACCEPT, id, { status: 101, protocol: socket.protocol || "" });
    });
    socket.on("message", (data, isBinary) => this.out(isBinary ? FRAME.WS_BINARY : FRAME.WS_TEXT, id, isBinary ? new Uint8Array(data) : data.toString()));
    socket.on("close", (code, reason) => { if (this.sockets.get(id) === socket) { this.sockets.delete(id); this.out(FRAME.WS_CLOSE, id, { code, reason: reason.toString().slice(0, 120) }); } });
    socket.on("error", () => { if (!accepted) this.out(FRAME.WS_ACCEPT, id, { status: 502 }); });
  }
}
