// SPDX-License-Identifier: AGPL-3.0-only
import http from "node:http";
import { WebSocketServer } from "ws";
import { FRAME, decodeFrame, encodeFrame, frameJson } from "../../packages/shared/noyau-home-protocol.js";

// Fake relay: accepts the instance tunnel, records every byte both ways, and plays the visitor side of WebSockets and requests.
export function startRelay({ publicHost, recorded = [] }) {
  const state = { tunnel: null, next: 1, visitors: new Map(), plain: new Map(), tamper: false };
  const server = http.createServer((_request, response) => { response.statusCode = 404; response.end(); });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => wss.handleUpgrade(request, socket, head, (tunnel) => {
    state.tunnel = tunnel;
    tunnel.on("message", (data, isBinary) => {
      recorded.push(Buffer.from(data));
      if (!isBinary) { if (String(data) === "ping") tunnel.send("pong"); return; }
      const frame = decodeFrame(new Uint8Array(data));
      state.visitors.get(frame.stream)?.frame(frame);
      state.plain.get(frame.stream)?.(frame);
    });
    tunnel.send(JSON.stringify({ t: "hello", url: `https://${publicHost}`, push: {} }));
  }));
  state.send = (type, stream, payload) => {
    let bytes = encodeFrame(type, stream, payload);
    if (state.tamper && type === FRAME.WS_BINARY) { bytes = bytes.slice(); bytes[bytes.length - 1] ^= 0x01; state.tamper = false; }
    recorded.push(Buffer.from(bytes));
    state.tunnel.send(bytes);
  };
  // What a browser's WebSocket becomes once the relay forwards it: WS_OPEN, then WS_BINARY frames.
  state.WebSocket = class RelayedWebSocket extends EventTarget {
    constructor(url) {
      super();
      this.readyState = 0; this.binaryType = "blob"; this.id = state.next++;
      state.visitors.set(this.id, this);
      const target = new URL(url);
      queueMicrotask(() => state.send(FRAME.WS_OPEN, this.id, { path: `${target.pathname}${target.search}`, headers: [["user-agent", "test"]], ip: "198.51.100.7", host: publicHost }));
    }
    frame({ type, payload }) {
      if (type === FRAME.WS_ACCEPT) {
        if (frameJson(payload).status === 101) { this.readyState = 1; this.dispatchEvent(new Event("open")); } else this.end(1006);
      } else if (type === FRAME.WS_BINARY) this.dispatchEvent(new MessageEvent("message", { data: payload.slice().buffer }));
      else if (type === FRAME.WS_TEXT) this.dispatchEvent(new MessageEvent("message", { data: new TextDecoder().decode(payload) }));
      else if (type === FRAME.WS_CLOSE) this.end(frameJson(payload).code || 1000);
    }
    end(code) { if (this.readyState === 3) return; this.readyState = 3; state.visitors.delete(this.id); this.dispatchEvent(Object.assign(new Event("close"), { code })); }
    send(data) { state.send(FRAME.WS_BINARY, this.id, new Uint8Array(data)); }
    close(code = 1000) { if (this.readyState === 3) return; state.send(FRAME.WS_CLOSE, this.id, { code }); this.end(code); }
  };
  // A browser request through the relay, in clear: the baseline the recorder must catch.
  state.plainRequest = (pathname) => new Promise((resolve) => {
    const id = state.next++; const chunks = [];
    state.plain.set(id, ({ type, payload }) => {
      if (type === FRAME.RES_BODY) chunks.push(Buffer.from(payload));
      if (type === FRAME.RES_END) { state.plain.delete(id); resolve(Buffer.concat(chunks).toString()); }
    });
    state.send(FRAME.REQ_HEAD, id, { method: "GET", path: pathname, headers: [], ip: "198.51.100.7", host: publicHost });
    state.send(FRAME.REQ_END, id);
  });
  return { server, state };
}
