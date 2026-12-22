// SPDX-License-Identifier: AGPL-3.0-only
// A minimal X11 client over the local socket: just the requests screen control needs (capture, XTEST input, keyboard
// map, raw input events), so no native module or system package (xdotool, scrot) has to be installed.
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const CONNECT_TIMEOUT_MS = 3000;
const REQUEST_TIMEOUT_MS = 10_000;
const AUTH_NAME = "MIT-MAGIC-COOKIE-1";
const ALL_PLANES = 0xffffffff;
const Z_PIXMAP = 2;
const GENERIC_EVENT = 35;
const XI_RAW_KEY_PRESS = 13;
const XI_RAW_BUTTON_PRESS = 15;
const XI_RAW_MOTION = 17;
const XI_ALL_DEVICES = 0;
const XI_ALL_MASTER_DEVICES = 1;
const FAKE = { keyPress: 2, keyRelease: 3, buttonPress: 4, buttonRelease: 5, motion: 6 };

export const pad4 = (length) => (4 - (length % 4)) % 4;

export function displayNumber(display) {
  const match = /^(?:unix)?:(\d+)(?:\.\d+)?$/.exec(String(display || ""));
  return match ? Number(match[1]) : null;
}

// The cookie of this display in an Xauthority file (big-endian records: family, address, number, name, data).
export function findCookie(buffer, display) {
  let offset = 0;
  const field = () => {
    const length = buffer.readUInt16BE(offset);
    const value = buffer.subarray(offset + 2, offset + 2 + length);
    offset += 2 + length;
    return value;
  };
  let fallback = null;
  while (offset + 2 < buffer.length) {
    offset += 2;
    field();
    const number = field().toString("latin1");
    const name = field().toString("latin1");
    const data = field();
    if (name !== AUTH_NAME) continue;
    if (number === String(display)) return data;
    if (!number) fallback ||= data;
  }
  return fallback;
}

// Where the session keeps its cookie: the environment first, then GDM's and the classic place.
export async function readCookie(display, env = process.env) {
  const uid = process.getuid?.();
  const files = [env.XAUTHORITY, uid !== undefined && `/run/user/${uid}/gdm/Xauthority`, path.join(os.homedir(), ".Xauthority")].filter(Boolean);
  for (const file of files) {
    const buffer = await fs.readFile(file).catch(() => null);
    const cookie = buffer && findCookie(buffer, display);
    if (cookie) return cookie;
  }
  return Buffer.alloc(0);
}

export function parseSetup(body) {
  const vendorLength = body.readUInt16LE(16);
  const formatCount = body[21];
  const setup = { minKeycode: body[26], maxKeycode: body[27] };
  const formatsAt = 32 + vendorLength + pad4(vendorLength);
  const screenAt = formatsAt + formatCount * 8;
  const depth = body[screenAt + 38];
  const formats = Array.from({ length: formatCount }, (_, index) => ({ depth: body[formatsAt + index * 8], bitsPerPixel: body[formatsAt + index * 8 + 1] }));
  return { ...setup, root: body.readUInt32LE(screenAt), widthPx: body.readUInt16LE(screenAt + 20), heightPx: body.readUInt16LE(screenAt + 22), depth, bitsPerPixel: formats.find((format) => format.depth === depth)?.bitsPerPixel || 32 };
}

export class X11Client {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    this.chunks = [];
    this.bufferedBytes = 0;
    this.onRawInput = null;
    this.isClosed = false;
    this.extensions = {};
  }

  static async connect({ display, env = process.env }) {
    const number = displayNumber(display);
    if (number === null) throw new Error("No local X11 display.");
    const cookie = await readCookie(number, env);
    const socket = net.createConnection(`/tmp/.X11-unix/X${number}`);
    const client = new X11Client(socket);
    try {
      await client.handshake(cookie);
      await client.loadExtensions();
    } catch (error) {
      client.close();
      throw error;
    }
    return client;
  }

  handshake(cookie) {
    const name = cookie.length ? Buffer.from(AUTH_NAME) : Buffer.alloc(0);
    const head = Buffer.alloc(12);
    head.write("l", 0);
    head.writeUInt16LE(11, 2);
    head.writeUInt16LE(name.length, 6);
    head.writeUInt16LE(cookie.length, 8);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The display does not answer.")), CONNECT_TIMEOUT_MS);
      const settle = (work, value) => { clearTimeout(timer); work(value); };
      this.setupHandler = (status, body) => {
        if (status !== 1) return settle(reject, new Error("The display refused the connection."));
        this.setup = parseSetup(body);
        settle(resolve);
      };
      this.socket.on("error", (error) => { this.fail(error); settle(reject, error); });
      this.socket.on("close", () => { this.fail(new Error("The display connection closed.")); settle(reject, new Error("The display connection closed.")); });
      this.socket.on("data", (chunk) => this.receive(chunk));
      this.socket.write(Buffer.concat([head, name, Buffer.alloc(pad4(name.length)), cookie, Buffer.alloc(pad4(cookie.length))]));
    });
  }

  receive(chunk) {
    this.chunks.push(chunk);
    this.bufferedBytes += chunk.length;
    for (;;) {
      const headBytes = this.setupHandler ? 8 : 32;
      if (this.bufferedBytes < headBytes) return;
      const head = this.peek(headBytes);
      const size = this.setupHandler ? 8 + head.readUInt16LE(6) * 4 : 32 + (head[0] === 1 || (head[0] & 0x7f) === GENERIC_EVENT ? head.readUInt32LE(4) * 4 : 0);
      if (this.bufferedBytes < size) return;
      const message = this.take(size);
      if (this.setupHandler) {
        const handler = this.setupHandler;
        this.setupHandler = null;
        handler(message[0], message.subarray(8));
      } else this.dispatch(message);
    }
  }

  // Chunks stay in a list until a message is whole: a 4K capture arrives in hundreds of them.
  peek(size) {
    if (this.chunks[0].length < size) this.chunks = [Buffer.concat(this.chunks)];
    return this.chunks[0];
  }

  take(size) {
    const all = this.chunks.length > 1 ? Buffer.concat(this.chunks) : this.chunks[0];
    this.chunks = all.length > size ? [all.subarray(size)] : [];
    this.bufferedBytes = all.length - size;
    return all.subarray(0, size);
  }

  dispatch(message) {
    const kind = message[0] & 0x7f;
    if (kind === 0 || kind === 1) {
      const sequence = message.readUInt16LE(2);
      const waiter = this.pending.get(sequence);
      if (!waiter) return;
      this.pending.delete(sequence);
      clearTimeout(waiter.timer);
      if (kind === 1) waiter.resolve(message);
      else waiter.reject(new Error(`X11 error ${message[1]} on request ${message[10]}.${message.readUInt16LE(8)}.`));
      return;
    }
    if (kind === GENERIC_EVENT && message[1] === this.extensions.XInputExtension?.opcode) this.handleRawEvent(message);
  }

  handleRawEvent(message) {
    const type = message.readUInt16LE(8);
    const kind = { [XI_RAW_KEY_PRESS]: "key", [XI_RAW_BUTTON_PRESS]: "button", [XI_RAW_MOTION]: "motion" }[type];
    if (kind) this.onRawInput?.({ kind, sourceId: message.readUInt16LE(20), detail: message.readUInt32LE(16) });
  }

  fail(error) {
    this.isClosed = true;
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.pending.clear();
  }

  // body excludes the 4-byte header; its length is a multiple of 4.
  send(opcode, detail, body = Buffer.alloc(0)) {
    if (this.isClosed) throw new Error("The display connection closed.");
    const head = Buffer.alloc(4);
    head[0] = opcode;
    head[1] = detail;
    head.writeUInt16LE(1 + body.length / 4, 2);
    this.sequence = (this.sequence + 1) & 0xffff;
    this.socket.write(Buffer.concat([head, body]));
    return this.sequence;
  }

  request(opcode, detail, body) {
    return new Promise((resolve, reject) => {
      const sequence = this.send(opcode, detail, body);
      const timer = setTimeout(() => { this.pending.delete(sequence); reject(new Error("The display does not answer.")); }, REQUEST_TIMEOUT_MS);
      this.pending.set(sequence, { resolve, reject, timer });
    });
  }

  async loadExtensions() {
    for (const name of ["XTEST", "XInputExtension", "XWAYLAND"]) {
      const text = Buffer.from(name);
      const body = Buffer.alloc(4 + text.length + pad4(text.length));
      body.writeUInt16LE(text.length, 0);
      text.copy(body, 4);
      const reply = await this.request(98, 0, body);
      if (reply[8]) this.extensions[name] = { opcode: reply[9] };
    }
    if (!this.extensions.XTEST) throw new Error("This display does not accept simulated input (XTEST).");
    if (!this.extensions.XInputExtension) throw new Error("This display does not report who uses the mouse (XInput).");
  }

  // Reports every key (with its keycode), button and motion of the real devices; XTEST's own devices (the agent) are left out.
  async watchPhysicalInput(listener) {
    const { opcode } = this.extensions.XInputExtension;
    const version = Buffer.alloc(4);
    version.writeUInt16LE(2, 0);
    version.writeUInt16LE(2, 2);
    await this.request(opcode, 47, version);
    const query = Buffer.alloc(4);
    query.writeUInt16LE(XI_ALL_DEVICES, 0);
    const devices = parseDevices(await this.request(opcode, 48, query));
    // Xwayland before 23.1 has no extension of its own; its devices give it away.
    this.isXwayland = Boolean(this.extensions.XWAYLAND) || devices.some((device) => /^xwayland-/i.test(device.name));
    const simulated = new Set(devices.filter((device) => /XTEST/i.test(device.name)).map((device) => device.id));
    this.onRawInput = ({ kind, sourceId, detail }) => { if (!simulated.has(sourceId)) listener(kind, detail); };
    const select = Buffer.alloc(16);
    select.writeUInt32LE(this.setup.root, 0);
    select.writeUInt16LE(1, 4);
    select.writeUInt16LE(XI_ALL_MASTER_DEVICES, 8);
    select.writeUInt16LE(1, 10);
    select.writeUInt32LE((1 << XI_RAW_KEY_PRESS) | (1 << XI_RAW_BUTTON_PRESS) | (1 << XI_RAW_MOTION), 12);
    this.send(opcode, 46, select);
  }

  // A round trip: every input sent before it has reached the display.
  sync() {
    return this.request(43, 0);
  }

  // The current size: the screen may have been resized or rotated since the connection.
  async geometry() {
    const body = Buffer.alloc(4);
    body.writeUInt32LE(this.setup.root, 0);
    const reply = await this.request(14, 0, body);
    return { widthPx: reply.readUInt16LE(16), heightPx: reply.readUInt16LE(18) };
  }

  async pointer() {
    const body = Buffer.alloc(4);
    body.writeUInt32LE(this.setup.root, 0);
    const reply = await this.request(38, 0, body);
    return { x: reply.readInt16LE(16), y: reply.readInt16LE(18), mask: reply.readUInt16LE(24) };
  }

  // Raw pixels, 4 bytes each, blue first.
  async image({ x, y, width, height }) {
    if (this.setup.bitsPerPixel !== 32) throw new Error("Only 24-bit colour displays are supported.");
    const body = Buffer.alloc(16);
    body.writeUInt32LE(this.setup.root, 0);
    body.writeInt16LE(x, 4);
    body.writeInt16LE(y, 6);
    body.writeUInt16LE(width, 8);
    body.writeUInt16LE(height, 10);
    body.writeUInt32LE(ALL_PLANES, 12);
    const reply = await this.request(73, Z_PIXMAP, body);
    return reply.subarray(32, 32 + width * height * 4);
  }

  fakeInput(type, detail, { x = 0, y = 0 } = {}) {
    const body = Buffer.alloc(32);
    body[0] = FAKE[type];
    body[1] = detail;
    body.writeUInt32LE(this.setup.root, 8);
    body.writeInt16LE(x, 20);
    body.writeInt16LE(y, 22);
    this.send(this.extensions.XTEST.opcode, 2, body);
  }

  async keyboardMapping() {
    const { minKeycode, maxKeycode } = this.setup;
    const count = maxKeycode - minKeycode + 1;
    const reply = await this.request(101, 0, Buffer.from([minKeycode, count, 0, 0]));
    const perKeycode = reply[1];
    return Array.from({ length: count }, (_, index) => ({
      keycode: minKeycode + index,
      keysyms: Array.from({ length: perKeycode }, (_unused, level) => reply.readUInt32LE(32 + (index * perKeycode + level) * 4)),
    }));
  }

  setKeycode(keycode, keysyms) {
    const body = Buffer.alloc(4 + keysyms.length * 4);
    body[0] = keycode;
    body[1] = keysyms.length;
    keysyms.forEach((keysym, index) => body.writeUInt32LE(keysym, 4 + index * 4));
    this.send(100, 1, body);
  }

  close() {
    this.onRawInput = null;
    this.socket.destroy();
  }
}

// XIQueryDevice reply: id and name of each device; its classes are skipped.
export function parseDevices(reply) {
  const devices = [];
  let offset = 32;
  for (let index = reply.readUInt16LE(8); index > 0; index -= 1) {
    const id = reply.readUInt16LE(offset);
    const classCount = reply.readUInt16LE(offset + 6);
    const nameLength = reply.readUInt16LE(offset + 8);
    devices.push({ id, name: reply.subarray(offset + 12, offset + 12 + nameLength).toString("utf8") });
    offset += 12 + nameLength + pad4(nameLength);
    for (let item = 0; item < classCount; item += 1) offset += reply.readUInt16LE(offset + 2) * 4;
  }
  return devices;
}
