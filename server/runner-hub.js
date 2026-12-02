// SPDX-License-Identifier: AGPL-3.0-only
import net from "node:net";
import { WebSocketServer } from "ws";
import { Mux, PROTOCOL_VERSION, normalizeResource, publicResource } from "../runner/protocol.mjs";

// Connexions actives des runners. Chaque ressource TCP partagée devient un port local 127.0.0.1:<port> sur la machine de Noyau.
const PING_MS = 15_000;
const STALE_MS = 45_000;
export const CLOSE_REVOKED = 4401;
export const CLOSE_REPLACED = 4409;

const PREAMBLE_MS = 10_000;
const DETECTABLE_APPS = new Set(["blender", "unity", "ollama", "lmstudio", "llama", "comfyui", "uvx"]);

// Ce que le runner a repéré sur sa machine, réduit à une liste connue pour l'assistant de partage.
export function normalizeDetected(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((item) => item && DETECTABLE_APPS.has(item.app)).slice(0, 20).map((item) => ({
    app: item.app,
    running: item.running === true,
    installed: item.installed === true,
    port: Number.isInteger(item.port) && item.port > 0 && item.port < 65536 ? item.port : null,
  }));
}

// TCP brut : première ligne « <clé>\n », retirée avant transmission. HTTP : en-tête Authorization: Bearer <clé>
// ou X-Noyau-Key sur la première requête ; la requête part intacte (la connexion reste au même client).
export function readPreamble(socket, http) {
  const limit = http ? 32 * 1024 : 256;
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const done = (error, value) => { clearTimeout(timer); socket.off("data", onData); socket.off("end", onEnd); socket.pause(); error ? reject(error) : resolve(value); };
    const onEnd = () => done(new Error("Fin avant la clé."));
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (http) {
        const end = buffer.indexOf("\r\n\r\n");
        if (end >= 0) {
          const headers = buffer.subarray(0, end).toString("latin1").split("\r\n").slice(1);
          const value = (name) => headers.find((line) => line.toLowerCase().startsWith(`${name}:`))?.slice(name.length + 1).trim() || "";
          const key = value("x-noyau-key") || value("authorization").replace(/^Bearer\s+/i, "");
          return done(null, { key, rest: buffer });
        }
      } else {
        const end = buffer.indexOf("\n");
        if (end >= 0) return done(null, { key: buffer.subarray(0, end).toString("utf8").trim(), rest: buffer.subarray(end + 1) });
      }
      if (buffer.length > limit) done(new Error("Préambule trop long."));
    };
    const timer = setTimeout(() => done(new Error("Clé attendue.")), PREAMBLE_MS);
    timer.unref?.();
    socket.on("data", onData);
    socket.once("end", onEnd);
  });
}

export class RunnerHub {
  constructor({ service, bundle = () => null, now = () => Date.now(), pingMs = PING_MS }) {
    Object.assign(this, { service, bundle, now, pingMs });
    this.sockets = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
    this.live = new Map();
    this.listeners = new Set();
  }

  onChange(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  changed(id) { for (const listener of this.listeners) try { listener(id); } catch { /* écouteur fautif */ } }

  static token(request) {
    const header = String(request.headers.authorization || "");
    return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  }

  // Le runner s'authentifie par son propre jeton (en-tête Authorization), jamais par cookie.
  handleUpgrade(request, socket, head) {
    const found = this.service.authenticate(RunnerHub.token(request));
    if (!found) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    this.sockets.handleUpgrade(request, socket, head, (websocket) => this.attach(found.id, websocket, request));
  }

  attach(id, websocket, request) {
    const previous = this.live.get(id);
    if (previous) this.drop(id, CLOSE_REPLACED, "Une autre connexion de ce runner a pris la place.");
    const source = request.socket.remoteAddress || "";
    const entry = { id, websocket, source, connectedAt: this.now(), latency: null, lastPong: this.now(), resources: [], ports: new Map(), locals: new Set(), ready: false };
    entry.mux = new Mux({
      initiator: "server",
      send: (frame) => { if (websocket.readyState === websocket.OPEN) websocket.send(frame); },
      onControl: (message) => this.control(entry, message),
    });
    this.live.set(id, entry);
    websocket.on("message", (data, binary) => { if (binary) entry.mux.receive(data); });
    websocket.on("close", () => this.release(entry));
    websocket.on("error", () => {});
    entry.timer = setInterval(() => {
      if (this.now() - entry.lastPong > STALE_MS) return this.drop(id, 1001, "Runner muet.");
      entry.mux.control({ type: "ping", t: this.now() });
    }, this.pingMs);
    entry.timer.unref?.();
    void this.service.audit({ runnerId: id, event: "connect", detail: source });
  }

  async control(entry, message) {
    if (message.type === "pong" && Number.isFinite(message.t)) {
      entry.lastPong = this.now();
      entry.latency = Math.max(0, this.now() - message.t);
      return;
    }
    if (message.type === "ping") return entry.mux.control({ type: "pong", t: message.t });
    if (message.type === "hello") return this.hello(entry, message);
  }

  async hello(entry, message) {
    if (this.live.get(entry.id) !== entry) return;
    const runner = this.service.get(entry.id);
    if (!runner) return this.drop(entry.id, CLOSE_REVOKED, "Runner révoqué.");
    const seen = new Set();
    const resources = (Array.isArray(message.resources) ? message.resources : []).map(normalizeResource).filter((item) => item && !seen.has(item.id) && seen.add(item.id)).slice(0, 50);
    entry.resources = resources.map(publicResource);
    await this.service.seen(entry.id, {
      resources: entry.resources,
      version: String(message.version || "").slice(0, 40) || runner.version,
      os: String(message.os || "").slice(0, 20) || runner.os,
      arch: String(message.arch || "").slice(0, 20) || runner.arch,
      hostname: String(message.hostname || "").slice(0, 60) || runner.hostname,
      detected: normalizeDetected(message.detected),
      // Runners older than this field do not report it: unknown, not off.
      autoUpdate: typeof message.autoUpdate === "boolean" ? message.autoUpdate : null,
    });
    await this.expose(entry);
    entry.ready = true;
    entry.mux.control({ type: "welcome", protocol: PROTOCOL_VERSION, runnerId: entry.id, name: runner.name, bundle: this.bundle() });
    this.changed(entry.id);
  }

  enabled(entry) {
    const disabled = new Set(this.service.get(entry.id)?.disabled || []);
    return entry.resources.filter((resource) => !disabled.has(resource.id) && resource.kind === "tcp");
  }

  // Ouvre (ou ferme) les ports locaux pour que les ressources activées suivent la liste blanche à tout moment.
  async expose(entry) {
    const wanted = new Set(this.enabled(entry).map((resource) => resource.id));
    for (const [resourceId, server] of entry.ports) if (!wanted.has(resourceId)) { server.close(); entry.ports.delete(resourceId); }
    for (const resourceId of wanted) {
      if (entry.ports.has(resourceId)) continue;
      const server = net.createServer({ allowHalfOpen: true }, (socket) => void this.forward(entry, resourceId, socket));
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      if (this.live.get(entry.id) !== entry) { server.close(); return; }
      entry.ports.set(resourceId, server);
    }
  }

  // Clés changées : les connexions locales déjà ouvertes avec l'ancienne clé sont coupées.
  async refresh(id, { rekeyed = false } = {}) {
    const entry = this.live.get(id);
    if (!entry?.ready) return;
    if (rekeyed) for (const socket of entry.locals) socket.destroy();
    await this.expose(entry);
    this.changed(id);
  }

  // Le port local est joignable par tout processus de la machine : la connexion doit d'abord présenter la clé de la ressource.
  async forward(entry, resourceId, socket) {
    socket.on("error", () => {});
    entry.locals.add(socket);
    socket.on("close", () => entry.locals.delete(socket));
    const resource = entry.resources.find((item) => item.id === resourceId);
    const head = await readPreamble(socket, resource?.protocol === "http").catch(() => null);
    if (!head || !this.service.keyMatches(entry.id, resourceId, head.key)) {
      const runner = this.service.get(entry.id);
      void this.service.audit({ runnerId: entry.id, ownerId: runner?.ownerId, event: "denied", resource: resourceId, actor: "local", detail: "clé absente ou invalide" });
      if (resource?.protocol === "http") {
        const body = "Clé de ressource Noyau absente ou invalide.";
        socket.end(`HTTP/1.1 401 Unauthorized\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
      }
      else socket.destroy();
      return;
    }
    try {
      const stream = await this.open(entry.id, resourceId, { actor: "local", detail: `${socket.remoteAddress}:${socket.remotePort}` });
      stream.on("error", () => socket.destroy());
      socket.on("close", () => stream.destroy());
      if (head.rest.length) stream.write(head.rest);
      socket.pipe(stream).pipe(socket);
    } catch {
      socket.destroy();
    }
  }

  // Ouvre un flux vers une ressource autorisée ; toute ouverture laisse une trace dans le journal d'accès.
  async open(id, resourceId, { actor = "noyau", detail = "" } = {}) {
    const entry = this.live.get(id);
    if (!entry?.ready) throw Object.assign(new Error("Runner hors ligne."), { statusCode: 409 });
    const runner = this.service.get(id);
    const resource = entry.resources.find((item) => item.id === resourceId);
    if (!runner || !resource || runner.disabled?.includes(resourceId)) throw Object.assign(new Error("Ressource non partagée."), { statusCode: 404 });
    const started = this.now();
    try {
      const stream = await entry.mux.open({ resource: resourceId });
      void this.service.audit({ runnerId: id, ownerId: runner.ownerId, event: "open", resource: resourceId, actor, detail });
      stream.once("close", () => void this.service.audit({ runnerId: id, ownerId: runner.ownerId, event: "close", resource: resourceId, actor, bytesIn: stream.bytesIn, bytesOut: stream.bytesOut, ms: this.now() - started }));
      return stream;
    } catch (error) {
      void this.service.audit({ runnerId: id, ownerId: runner.ownerId, event: "denied", resource: resourceId, actor, detail: error.message });
      throw Object.assign(error, { statusCode: error.statusCode || 502 });
    }
  }

  status(id) {
    const entry = this.live.get(id);
    if (!entry) return { online: false };
    return {
      online: entry.ready,
      connectedAt: entry.connectedAt,
      latency: entry.latency,
      streams: entry.mux.streams.size,
      endpoints: Object.fromEntries([...entry.ports].map(([resourceId, server]) => [resourceId, `127.0.0.1:${server.address().port}`])),
    };
  }

  drop(id, code = 1000, reason = "") {
    const entry = this.live.get(id);
    if (!entry) return false;
    this.release(entry);
    try { entry.websocket.close(code, reason); } catch { /* déjà fermée */ }
    setTimeout(() => entry.websocket.terminate?.(), 1000).unref?.();
    return true;
  }

  release(entry) {
    if (this.live.get(entry.id) !== entry) return;
    this.live.delete(entry.id);
    clearInterval(entry.timer);
    entry.mux.close("Runner déconnecté.");
    for (const server of entry.ports.values()) server.close();
    entry.ports.clear();
    for (const socket of entry.locals) socket.destroy();
    void this.service.audit({ runnerId: entry.id, event: "disconnect" });
    void this.service.seen(entry.id);
    this.changed(entry.id);
  }

  close() {
    for (const entry of [...this.live.values()]) this.drop(entry.id, 1001, "Noyau s'arrête.");
    this.sockets.close();
  }
}
