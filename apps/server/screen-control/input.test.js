// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { DRIVERS, pickDriver, UNAVAILABLE } from "./drivers.js";
import { encodeScreen } from "./image.js";
import { KeyMap, parseCombo } from "./keys.js";
import { scaledSize, toScreenPoint, toScreenRegion } from "./scale.js";
import { linuxX11Driver } from "./drivers/linux-x11.js";
import { displayNumber, findCookie, parseDevices } from "./drivers/x11-client.js";

const SCREEN_4K = { widthPx: 3840, heightPx: 2160 };

test("the agent works on a reduced image and its points land on the real screen", () => {
  assert.deepEqual(scaledSize(SCREEN_4K), { widthPx: 1280, heightPx: 720, scale: 1 / 3 });
  assert.deepEqual(scaledSize({ widthPx: 1024, heightPx: 768 }), { widthPx: 1024, heightPx: 768, scale: 1 });
  assert.deepEqual(toScreenPoint({ x: 0, y: 0 }, SCREEN_4K), { x: 1, y: 1 });
  assert.deepEqual(toScreenPoint({ x: 640, y: 360 }, SCREEN_4K), { x: 1921, y: 1081 });
  assert.deepEqual(toScreenPoint({ x: 1280, y: 720 }, SCREEN_4K), { x: 3839, y: 2159 });
  assert.deepEqual(toScreenPoint({ x: 10, y: 20 }, { widthPx: 1024, heightPx: 768 }), { x: 10, y: 20 });
  for (const point of [{ x: -1, y: 5 }, { x: 1281, y: 5 }, { x: null, y: 5 }, { x: "a", y: 5 }, {}]) assert.throws(() => toScreenPoint(point, SCREEN_4K), /1280x720/);
});

test("a zoomed region is cut at the screen edges", () => {
  assert.deepEqual(toScreenRegion({ x: 1200, y: 700, width: 400, height: 400 }, SCREEN_4K), { x: 3601, y: 2101, width: 239, height: 59 });
  assert.throws(() => toScreenRegion({ x: 10, y: 10, width: 1, height: 1 }, SCREEN_4K), /too small/);
});

test("X11 pixels come out in their real colours, at the agent's size", async () => {
  const capture = { widthPx: 64, heightPx: 32, data: Buffer.alloc(64 * 32 * 4) };
  for (let offset = 0; offset < capture.data.length; offset += 4) capture.data.set([10, 120, 240, 0], offset);
  const image = await encodeScreen(capture, { maxWidthPx: 32, format: "png" });
  assert.deepEqual([image.widthPx, image.heightPx], [32, 16]);
  const { data, info } = await sharp(image.data).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 3);
  assert.deepEqual([...data.subarray(0, 3)], [240, 120, 10]);
});

test("shortcuts use the browser tool's key names, and their usual other names", () => {
  assert.deepEqual(parseCombo("Control+Shift+s"), { modifiers: ["Control", "Shift"], key: "s" });
  assert.deepEqual(parseCombo("Ctrl+Return"), { modifiers: ["Control"], key: "Enter" });
  assert.deepEqual(parseCombo("Control++"), { modifiers: ["Control"], key: "+" });
  assert.deepEqual(parseCombo("+"), { modifiers: [], key: "+" });
  assert.deepEqual(parseCombo("Alt+PrintScreen"), { modifiers: ["Alt"], key: "PrintScreen" });
  assert.deepEqual(parseCombo("Print"), { modifiers: [], key: "PrintScreen" });
  assert.deepEqual(new KeyMap([{ keycode: 107, keysyms: [0xff61] }]).comboOf("PrintScreen"), { keycode: 107, holds: [] });
  for (const combo of ["", "Hyper+a", "F13", "Control+", "abc"]) assert.throws(() => parseCombo(combo), /Unknown key/);
});

test("characters follow the keyboard layout in use, Caps Lock and AltGr included", () => {
  // Columns: French (plain, Shift), US (plain, Shift), French with AltGr (plain, Shift).
  const mapping = [
    { keycode: 24, keysyms: [0x61, 0x41, 0x71, 0x51, 0, 0] },
    { keycode: 11, keysyms: [0xe9, 0x32, 0x32, 0x40, 0x7e, 0] },
    { keycode: 50, keysyms: [0xffe1, 0, 0, 0, 0, 0] },
    { keycode: 37, keysyms: [0xffe3, 0, 0, 0, 0, 0] },
    { keycode: 108, keysyms: [0xfe03, 0, 0, 0, 0, 0] },
    { keycode: 200, keysyms: [0, 0, 0, 0, 0, 0] },
  ];
  const french = new KeyMap(mapping);
  assert.deepEqual(french.strokeOf("a"), { keycode: 24, holds: [] });
  assert.deepEqual(french.strokeOf("A"), { keycode: 24, holds: [50] });
  assert.deepEqual(french.strokeOf("~"), { keycode: 11, holds: [108] });
  assert.equal(french.strokeOf("日"), null);
  assert.equal(french.spareKeycode(), 200);
  assert.deepEqual(french.comboOf("Control+A"), { keycode: 24, holds: [37] });
  assert.deepEqual(new KeyMap(mapping, 1 << 13).strokeOf("q"), { keycode: 24, holds: [] });
  assert.deepEqual(new KeyMap(mapping, 1 << 1).strokeOf("a"), { keycode: 24, holds: [50] });
  assert.deepEqual(new KeyMap(mapping, 1 << 1).strokeOf("é"), { keycode: 11, holds: [50] });
});

// Only the X11 driver is in play here: other drivers (Wayland, macOS, Windows) bring their own tests next to them.
const X11_ONLY = DRIVERS.filter((module) => module.info.id === "linux-x11");

test("only a local X11 session has an X11 driver; the others say why not", () => {
  const pick = (options) => pickDriver({ platform: "linux", env: { DISPLAY: ":0" }, hasSocket: () => true, drivers: X11_ONLY, ...options });
  assert.equal(pick({}).reason, null);
  assert.equal(typeof pick({}).driver.capture, "function");
  const cases = {
    macos: { platform: "darwin" }, windows: { platform: "win32" }, unsupported: { platform: "freebsd" },
    wayland: { env: { DISPLAY: ":0", XDG_SESSION_TYPE: "wayland" } }, "no-display": { hasSocket: () => false },
    "no-display without DISPLAY": { env: {}, reason: "no-display" },
  };
  for (const [name, options] of Object.entries(cases)) {
    const reason = options.reason || name;
    assert.deepEqual(pick(Object.fromEntries(Object.entries(options).filter(([key]) => key !== "reason"))), { driver: null, reason });
    assert.ok(UNAVAILABLE[reason]);
  }
});

test("every discovered driver answers detection with a known reason on every platform", () => {
  for (const module of DRIVERS) {
    assert.ok(module.info.id && module.info.platforms.length && typeof module.create === "function", module.info.id);
    for (const platform of ["linux", "darwin", "win32"]) {
      if (!module.info.platforms.includes(platform)) continue;
      const verdict = module.detect({ platform, env: {}, hasSocket: () => false });
      assert.ok(verdict.available === true || UNAVAILABLE[verdict.reason], `${module.info.id} on ${platform}: unknown reason ${verdict.reason}`);
    }
  }
  // Without a driver for the platform, pickDriver names the platform, never a crash.
  assert.deepEqual(pickDriver({ platform: "freebsd", drivers: [] }), { driver: null, reason: "unsupported" });
});

test("X11 records: display number, cookie and devices", () => {
  assert.equal(displayNumber(":1.0"), 1);
  assert.equal(displayNumber("host:0"), null);
  const field = (value) => { const bytes = Buffer.from(value); const size = Buffer.alloc(2); size.writeUInt16BE(bytes.length); return Buffer.concat([size, bytes]); };
  const record = (display, name, data) => Buffer.concat([Buffer.from([1, 0]), field("pc"), field(display), field(name), field(data)]);
  const file = Buffer.concat([record("1", "MIT-MAGIC-COOKIE-1", "one"), record("0", "OTHER", "bad"), record("0", "MIT-MAGIC-COOKIE-1", "zero")]);
  assert.equal(findCookie(file, 0).toString(), "zero");
  assert.equal(findCookie(file, 5), null);

  const reply = Buffer.alloc(32 + 24 + 4 + 20);
  reply.writeUInt16LE(2, 8);
  reply.writeUInt16LE(4, 32);
  reply.writeUInt16LE(1, 38);
  reply.writeUInt16LE(5, 40);
  reply.write("XTEST", 44);
  reply.writeUInt16LE(1, 54);
  reply.writeUInt16LE(9, 56);
  reply.writeUInt16LE(5, 64);
  reply.write("Mouse", 68);
  assert.deepEqual(parseDevices(reply), [{ id: 4, name: "XTEST" }, { id: 9, name: "Mouse" }]);
});

test("the X11 driver refuses Xwayland, whatever the environment says", async () => {
  const sent = [];
  let isClosed = false;
  const client = (isXwayland) => ({ isXwayland, isClosed: false, keyboardMapping: async () => [{ keycode: 9, keysyms: [0xff1b] }], watchPhysicalInput: async () => {}, close: () => { isClosed = true; }, fakeInput: (...input) => { sent.push(input); }, sync: async () => {}, geometry: async () => ({ widthPx: 800, heightPx: 600 }) });
  const driver = linuxX11Driver({ env: { DISPLAY: ":0" }, connect: async () => client(true) });
  await assert.rejects(driver.open(() => {}), { statusCode: 503, message: UNAVAILABLE.wayland });
  await assert.rejects(driver.move({ x: 1, y: 1 }), { statusCode: 503 });
  assert.deepEqual([isClosed, sent], [true, []]);
  await linuxX11Driver({ env: { DISPLAY: ":0" }, connect: async () => client(false) }).open(() => {});
});
