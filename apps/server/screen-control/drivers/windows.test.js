// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests that run anywhere: the driver talks to a scripted stand-in for windows-host.ps1.
import assert from "node:assert/strict";
import { test } from "node:test";
import { create, detect, info, windowsDriver } from "./windows.js";

// A host in Node: answers the same line protocol and records what it was asked.
const HOST = `
const readline = require("node:readline");
const zlib = require("node:zlib");
const rl = readline.createInterface({ input: process.stdin });
const out = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
rl.on("line", (line) => {
  const q = JSON.parse(line);
  const reply = (result) => out({ id: q.id, ok: true, result });
  if (process.env.SEEN) require("node:fs").appendFileSync(process.env.SEEN, JSON.stringify(q) + "\\n");
  if (q.cmd === "init") { reply({ widthPx: 4, heightPx: 2 }); out({ event: "input", kind: "key" }); }
  else if (q.cmd === "size") reply({ widthPx: 4, heightPx: 2 });
  else if (q.cmd === "capture") reply({ widthPx: q.width, heightPx: q.height, data: zlib.deflateRawSync(Buffer.alloc(q.width * q.height * 4, 7)).toString("base64") });
  else if (q.cmd === "scan") reply(q.text === "A" ? { vk: 0x41, state: 1 } : q.text === "a" ? { vk: 0x41, state: 0 } : q.text === "€" ? null : { vk: 0xbe, state: 0 });
  else if (q.cmd === "field") { globalThis.reads = (globalThis.reads || 0) + 1; reply("abcdef".slice(0, 2 * globalThis.reads)); }
  else if (process.env.DEAF && ["windows", "locked", "password"].includes(q.cmd)) out({ id: q.id, error: "no answer" });
  else if (q.cmd === "page" && process.env.HANGS) process.on("SIGTERM", () => setTimeout(() => process.exit(0), 150));
  else if (q.cmd === "windows" && process.env.HANGS) setTimeout(() => reply(["late"]), 400);
  else if (q.cmd === "page") reply(null);
  else if (q.cmd === "windowAt") { if (q.x === 1) out({ id: q.id, error: "Windows does not say which program is under this point." }); else reply({ id: 9, title: q.x + "," + q.y, app: "vault" }); }
  else if (q.cmd === "fail") out({ id: q.id, error: "nope" });
  else reply(null);
});
`;

async function withHost(run, env = {}, options = {}) {
  const { spawn } = await import("node:child_process");
  const driver = windowsDriver({ ...options, command: process.execPath, args: ["-e", HOST], spawnHost: (cmd, args, options) => spawn(cmd, args, { ...options, env: { ...process.env, ...env } }) });
  try { return await run(driver); } finally { driver.close(); }
}

test("the driver describes itself for drivers.js", () => {
  assert.equal(info.id, "windows");
  assert.deepEqual(info.platforms, ["win32"]);
  assert.equal(typeof create, "function");
  assert.equal(create().id, "windows");
});

test("detect refuses a services session and accepts a user session", () => {
  assert.deepEqual(detect({ env: { SESSIONNAME: "Services" } }), { available: false, reason: "no-display" });
  assert.deepEqual(detect({ env: { SESSIONNAME: "Console" } }), { available: true });
  assert.deepEqual(detect({ env: {} }), { available: true });
});

test("open reports the real input the host sends and size comes from the host", async () => {
  await withHost(async (driver) => {
    const seen = [];
    await driver.open((kind) => seen.push(kind));
    assert.deepEqual(await driver.size(), { widthPx: 4, heightPx: 2 });
    assert.deepEqual(seen, ["key"]);
  });
});

test("capture inflates the picture and checks its size", async () => {
  await withHost(async (driver) => {
    const shot = await driver.capture();
    assert.equal(shot.widthPx, 4);
    assert.equal(shot.data.length, 4 * 2 * 4);
    assert.equal(shot.data[0], 7);
    const part = await driver.capture({ x: 1, y: 0, width: 2, height: 1 });
    assert.equal(part.data.length, 8);
  });
});

test("a chord is sent as modifiers down, key down, key up, modifiers up, in one call", async (t) => {
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(`${tmpdir()}/noyau-win-`);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const seenFile = `${dir}/seen`;
  await withHost(async (driver) => {
    await driver.press("Control+Shift+Enter");
    await driver.press("Alt+F4");
    await driver.press("A");
  }, { SEEN: seenFile });
  const keys = readFileSync(seenFile, "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((q) => q.cmd === "keys");
  assert.deepEqual(keys[0].vks, [0xa2, 0xa0, 0x0d, 0x0d, 0xa0, 0xa2]);
  assert.deepEqual(keys[0].downs, [true, true, true, false, false, false]);
  assert.deepEqual(keys[1].vks, [0xa4, 0x73, 0x73, 0xa4]);
  // "A" is Shift+a in the layout.
  assert.deepEqual(keys[2].vks, [0xa0, 0x41, 0x41, 0xa0]);
});

test("a key the keyboard lacks and an unknown key name are refused with a sentence", async () => {
  await withHost(async (driver) => {
    await assert.rejects(driver.press("€"), /cannot type/);
    await assert.rejects(driver.press("Control+Banana"), /Unknown key/);
  });
});

test("type sends one character at a time and stops when beforeEach throws", async () => {
  await withHost(async (driver) => {
    let count = 0;
    await assert.rejects(driver.type("abcdef", async () => { count += 1; if (count === 3) throw new Error("taken over"); }), /taken over/);
    assert.equal(count, 3);
  });
});

test("fieldValue waits until the application has handled every keystroke", async () => {
  await withHost(async (driver) => { assert.equal(await driver.fieldValue(), "abcdef"); });
});

test("host errors reach the caller and a silent host does not hang the driver", async () => {
  await withHost(async (driver) => {
    await driver.open(() => {});
    assert.equal(await driver.readPage().then((page) => page.note), "The accessibility service did not answer: use screenshots.");
    assert.deepEqual(await driver.chromeWindows(), []);
  });
});

test("a failed check of the front window, the lock or the password field is an error, never a reassuring answer", () => withHost(async (driver) => {
  for (const check of ["windows", "isLocked", "isPasswordFocused"]) await assert.rejects(driver[check](), /no answer/, check);
}, { DEAF: "1" }));

test("non-ASCII text crosses the line protocol as escapes", async (t) => {
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(`${tmpdir()}/noyau-win-`);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await withHost((driver) => driver.type("é€😀"), { SEEN: `${dir}/seen` });
  const raw = readFileSync(`${dir}/seen`, "utf8");
  assert.match(raw, /"text":"é"/);
  assert.match(raw, /"text":"😀"/);
});

test("a stuck host that ends late does not fail the calls of the one that replaced it", async () => {
  await withHost(async (driver) => {
    assert.match((await driver.readPage()).note, /did not answer/);
    assert.deepEqual(await driver.windows(), ["late"]);
  }, { HANGS: "1" }, { pageTimeoutMs: 200 });
});

test("windowAt asks for whole pixels, and an unreadable program is an error, never null", async () => {
  await withHost(async (driver) => {
    assert.deepEqual(await driver.windowAt({ x: 10.6, y: 20.2 }), { id: 9, title: "11,20", app: "vault" });
    await assert.rejects(driver.windowAt({ x: 1, y: 1 }), /which program/);
  });
});
