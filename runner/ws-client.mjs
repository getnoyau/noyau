// SPDX-License-Identifier: AGPL-3.0-only
// Client WebSocket minimal (RFC 6455) sans dépendance, pour que le runner tienne en quelques fichiers.
// TLS : certificat reconnu par le système, ou clé publique épinglée (Noyau sert souvent un certificat de son autorité locale).
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import net from "node:net";
import tls from "node:tls";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_MESSAGE = 4 * 1024 * 1024;

// Empreinte « sha256//base64 » de la clé publique (SPKI), comme curl --pinnedpubkey.
export function publicKeyPin(certificate) {
  if (!certificate?.publicKey) return null;
  const key = certificate.publicKey.export({ type: "spki", format: "der" });
  return `sha256//${crypto.createHash("sha256").update(key).digest("base64")}`;
}

const isLoopback = (host) => host === "localhost" || host === "::1" || /^127\./.test(host);

// Ouvre une connexion TLS (ou TCP en boucle locale) et vérifie le serveur. Partagé avec les téléchargements de mise à jour.
export function secureConnect(url, { pin = null, timeout = 15_000 } = {}) {
  const target = new URL(url);
  const secure = target.protocol === "wss:" || target.protocol === "https:";
  const host = target.hostname.replace(/^\[|\]$/g, "");
  const port = Number(target.port) || (secure ? 443 : 80);
  if (!secure && !isLoopback(host)) return Promise.reject(new Error("Connexion non chiffrée refusée hors de cette machine."));
  return new Promise((resolve, reject) => {
    const socket = secure ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: false, ALPNProtocols: ["http/1.1"] }) : net.connect({ host, port });
    const timer = setTimeout(() => { socket.destroy(); reject(new Error("Noyau ne répond pas.")); }, timeout);
    socket.once("error", (error) => { clearTimeout(timer); reject(error); });
    socket.once(secure ? "secureConnect" : "connect", () => {
      clearTimeout(timer);
      if (secure && !socket.authorized) {
        const seen = publicKeyPin(socket.getPeerX509Certificate?.());
        if (!pin || seen !== pin) {
          socket.destroy();
          return reject(Object.assign(new Error(pin ? "Le certificat de Noyau ne correspond pas à l'empreinte enregistrée." : `Certificat non reconnu (${socket.authorizationError}).`), { code: "TLS_PIN" }));
        }
      }
      socket.setNoDelay(true);
      resolve(socket);
    });
  });
}

export class WebSocketClient extends EventEmitter {
  static async connect(url, options = {}) {
    const socket = await secureConnect(url, options);
    const client = new WebSocketClient(socket);
    await client.handshake(new URL(url), options.headers || {});
    return client;
  }

  constructor(socket) {
    super();
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.open = false;
  }

  handshake(url, headers) {
    const key = crypto.randomBytes(16).toString("base64");
    const expected = crypto.createHash("sha1").update(key + GUID).digest("base64");
    const lines = [`GET ${url.pathname}${url.search} HTTP/1.1`, `Host: ${url.host}`, "Upgrade: websocket", "Connection: Upgrade", `Sec-WebSocket-Key: ${key}`, "Sec-WebSocket-Version: 13", ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`)];
    this.socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    return new Promise((resolve, reject) => {
      let head = Buffer.alloc(0);
      const fail = (error) => { cleanup(); this.socket.destroy(); reject(error); };
      const onData = (chunk) => {
        head = Buffer.concat([head, chunk]);
        const end = head.indexOf("\r\n\r\n");
        if (end < 0) { if (head.length > 16384) fail(new Error("Réponse HTTP trop longue.")); return; }
        const [status, ...fields] = head.subarray(0, end).toString("latin1").split("\r\n");
        const code = Number(status.split(" ")[1]);
        const accept = fields.find((line) => /^sec-websocket-accept:/i.test(line))?.split(":")[1]?.trim();
        if (code !== 101) return fail(Object.assign(new Error(code === 401 || code === 403 ? "Noyau refuse ce runner." : `Noyau a répondu ${code}.`), { status: code }));
        if (accept !== expected) return fail(new Error("Poignée de main WebSocket invalide."));
        cleanup();
        this.open = true;
        this.socket.on("data", (data) => this.receive(data));
        this.socket.on("close", () => this.finish(1006, "Connexion perdue."));
        this.socket.on("error", (error) => this.emit("error", error));
        this.socket.on("drain", () => this.emit("drain"));
        const rest = head.subarray(end + 4);
        resolve();
        if (rest.length) this.receive(rest);
      };
      const onClose = () => fail(new Error("Connexion fermée pendant la poignée de main."));
      const cleanup = () => { this.socket.off("data", onData); this.socket.off("close", onClose); this.socket.off("error", fail); };
      this.socket.on("data", onData);
      this.socket.once("close", onClose);
      this.socket.once("error", fail);
    });
  }

  get bufferedAmount() { return this.socket.writableLength; }

  send(data) { return this.frame(typeof data === "string" ? 0x1 : 0x2, Buffer.isBuffer(data) ? data : Buffer.from(data)); }

  frame(opcode, payload) {
    if (!this.open) return false;
    const mask = crypto.randomBytes(4);
    const length = payload.length;
    const header = length < 126 ? Buffer.alloc(2) : length < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    if (length < 126) header[1] = 0x80 | length;
    else if (length < 65536) { header[1] = 0x80 | 126; header.writeUInt16BE(length, 2); }
    else { header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(length), 2); }
    const masked = Buffer.allocUnsafe(length);
    for (let index = 0; index < length; index += 1) masked[index] = payload[index] ^ mask[index & 3];
    return this.socket.write(Buffer.concat([header, mask, masked]));
  }

  receive(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    while (this.buffer.length >= 2) {
      const first = this.buffer[0], second = this.buffer[1];
      let length = second & 0x7f, offset = 2;
      if (second & 0x80) return this.protocolError("Trame masquée venue du serveur.");
      if (length === 126) { if (this.buffer.length < 4) return; length = this.buffer.readUInt16BE(2); offset = 4; }
      else if (length === 127) { if (this.buffer.length < 10) return; const big = this.buffer.readBigUInt64BE(2); if (big > BigInt(MAX_MESSAGE)) return this.protocolError("Message trop grand."); length = Number(big); offset = 10; }
      if (this.buffer.length < offset + length) return;
      const payload = this.buffer.subarray(offset, offset + length);
      this.buffer = this.buffer.subarray(offset + length);
      const opcode = first & 0x0f, fin = Boolean(first & 0x80);
      if (opcode === 0x8) { this.frame(0x8, payload.subarray(0, 2)); return this.finish(payload.length >= 2 ? payload.readUInt16BE(0) : 1005, payload.subarray(2).toString("utf8")); }
      if (opcode === 0x9) { this.frame(0xA, payload); continue; }
      if (opcode === 0xA) { this.emit("pong", payload); continue; }
      if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
        this.fragments.push(Buffer.from(payload));
        if (opcode !== 0x0) this.messageType = opcode;
        const size = this.fragments.reduce((sum, part) => sum + part.length, 0);
        if (size > MAX_MESSAGE) return this.protocolError("Message trop grand.");
        if (!fin) continue;
        const message = Buffer.concat(this.fragments);
        this.fragments = [];
        this.emit("message", this.messageType === 0x1 ? message.toString("utf8") : message, this.messageType === 0x2);
        continue;
      }
      return this.protocolError("Code d'opération inconnu.");
    }
  }

  protocolError(reason) { this.close(1002, reason); }

  close(code = 1000, reason = "") {
    if (!this.open) return;
    const body = Buffer.alloc(2 + Buffer.byteLength(reason));
    body.writeUInt16BE(code, 0);
    body.write(reason, 2);
    this.frame(0x8, body);
    this.finish(code, reason);
    setTimeout(() => this.socket.destroy(), 500).unref();
  }

  finish(code, reason) {
    if (!this.open && this.closed) return;
    this.open = false;
    if (this.closed) return;
    this.closed = true;
    this.socket.end();
    this.emit("close", code, reason);
  }
}
