// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests that run anywhere: the driver talks to a scripted stand-in for windows-host.ps1.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isSensitivePanel } from "../settings-panels.js";
import { useDesktopSocket } from "../wsl.js";
import { create, detect, info, NO_DESKTOP, windowsDriver } from "./windows.js";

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
  else if (q.cmd === "panel") { const answers = process.env.PANELS.split(";")[globalThis.step || 0].split("|"); globalThis.panels = (globalThis.panels || 0) + 1; const answer = answers[Math.min(globalThis.panels, answers.length) - 1]; if (answer === "error") out({ id: q.id, error: "nope" }); else { const [pairs, picture = "same"] = answer.split("@"); reply({ pairs, picture }); } }
  else if (q.cmd === "move") { globalThis.step = q.x; globalThis.panels = 0; reply(null); }
  else if (q.cmd === "page" && process.env.HANGS) process.on("SIGTERM", () => setTimeout(() => process.exit(0), 150));
  else if (q.cmd === "windows" && process.env.HANGS) setTimeout(() => reply(["late"]), 400);
  else if (q.cmd === "page") reply(null);
  else if (q.cmd === "power") { if (process.env.POWER === "error") out({ id: q.id, error: "Windows does not say what this system menu offers. Try again." }); else reply(process.env.POWER === "true"); }
  else if (q.cmd === "windowAt") { if (q.x === 1) out({ id: q.id, error: "Windows does not say which program is under this point." }); else reply({ id: 9, title: q.x + "," + q.y, app: "vault" }); }
  else if (q.cmd === "fail") out({ id: q.id, error: "nope" });
  else reply(null);
});
`;

async function withHost(run, env = {}, options = {}) {
  const { spawn } = await import("node:child_process");
  const driver = windowsDriver({ panelSteadyMs: 5, ...options, command: process.execPath, args: ["-e", HOST], spawnHost: (cmd, args, options) => spawn(cmd, args, { ...options, env: { ...process.env, ...env } }) });
  try { return await run(driver); } finally { driver.close(); }
}

test("the driver describes itself for drivers.js", () => {
  assert.equal(info.id, "windows");
  assert.deepEqual(info.platforms, ["win32", "linux"]);
  assert.equal(typeof create, "function");
  assert.equal(create().id, "windows");
});

test("detect refuses a services session and accepts a user session", () => {
  assert.deepEqual(detect({ platform: "win32", env: { SESSIONNAME: "Services" } }), { available: false, reason: "no-display" });
  assert.deepEqual(detect({ platform: "win32", env: { SESSIONNAME: "Console" } }), { available: true });
  assert.deepEqual(detect({ platform: "win32", env: {} }), { available: true });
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

test("settingsPanel names the page only when two reads agree, and only for the Settings app", async () => {
  const settings = { id: 7, app: "SystemSettings", title: "Settings" };
  const cases = [
    ["Vpn_Add Vpn_Costed", "Vpn_Add Vpn_Costed"],
    ["Display_Scaling|Users_AddOtherUser", null],
    ["WindowsDefender_DefenderSubheader|Handler_WindowsSecurity WindowsDefender_DefenderSubheader", null],
    ["Display_Scaling@old|Display_Scaling@new", null],
    ["Display_Scaling@|Display_Scaling@", null],
    ["", null],
    ["error", null],
    ["Display_Scaling|error", null],
  ];
  await Promise.all(cases.map(([PANELS, expected]) => withHost(async (driver) => { assert.equal(await driver.settingsPanel(settings), expected, PANELS); }, { PANELS })));
  await withHost(async (driver) => { assert.equal(await driver.settingsPanel({ id: 7, app: "notepad" }), undefined); }, { PANELS: "Display_Scaling" });
});

test("a sensitive heading in the Settings title asks for the card even when the ids look harmless", async () => {
  await withHost(async (driver) => {
    const settings = (title) => ({ id: 7, app: "SystemSettings", title });
    const judged = async (title) => isSensitivePanel({ ...settings(title), panel: await driver.settingsPanel(settings(title)) });
    assert.equal(await judged("Paramètres - Comptes - Options de connexion"), true);
    assert.equal(await judged("Paramètres - Confidentialité et sécurité"), true);
    assert.equal(await judged("Paramètres - Système - Écran"), false);
  }, { PANELS: "Display_Scaling" });
});

test("a heading and a panel that could not be read in time still ask for the card", async () => {
  await withHost(async (driver) => {
    // What the host sends past its time limit: the bare title, no names, no picture.
    const settings = { id: 7, app: "SystemSettings", title: "Settings" };
    assert.equal(await driver.settingsPanel(settings), null);
    assert.equal(isSensitivePanel({ ...settings, panel: null }), true);
  }, { PANELS: "@" });
});

test("settingsPanel waits on a page seen for the first time and answers at once on a known one", async () => {
  const settings = { id: 7, app: "SystemSettings", title: "Settings" };
  const timed = async (driver, window = settings) => { const began = Date.now(); const panel = await driver.settingsPanel(window); return { panel, isWaited: Date.now() - began >= 300 }; };
  await withHost(async (driver) => {
    assert.deepEqual(await timed(driver), { panel: "Display_Scaling", isWaited: true });
    assert.deepEqual(await timed(driver), { panel: "Display_Scaling", isWaited: false });
    assert.deepEqual(await timed(driver, { ...settings, id: 8 }), { panel: "Display_Scaling", isWaited: true }, "another Settings window starts from nothing");
  }, { PANELS: "Display_Scaling@display" }, { panelSteadyMs: 300 });
});

test("the old picture under the names of the new page is never taken for the new page", async () => {
  const settings = { id: 7, app: "SystemSettings", title: "Settings" };
  // The test moves the page on, not the number of reads: a timer that fires early adds one.
  const goTo = (driver, step) => driver.move({ x: step, y: 0 });
  await withHost(async (driver) => {
    assert.equal(await driver.settingsPanel(settings), "Users_AddOtherUser");
    await goTo(driver, 1);
    assert.equal(await driver.settingsPanel(settings), null, "a picture under two sets of names");
    await goTo(driver, 2);
    assert.equal(await driver.settingsPanel(settings), "Display_Scaling", "both were forgotten: the page is judged again");
  }, { PANELS: "Users_AddOtherUser@old;Display_Scaling@old;Display_Scaling@new" });
  await withHost(async (driver) => {
    assert.equal(await driver.settingsPanel(settings), "Users_AddOtherUser");
    await goTo(driver, 1);
    assert.equal(await driver.settingsPanel(settings), null, "the picture changes during the check");
  }, { PANELS: "Users_AddOtherUser@old;Display_Scaling@old|Display_Scaling@new" });
});

test("a stuck host that ends late does not fail the calls of the one that replaced it", async () => {
  await withHost(async (driver) => {
    assert.match((await driver.readPage()).note, /did not answer/);
    assert.deepEqual(await driver.windows(), ["late"]);
  }, { HANGS: "1" }, { pageTimeoutMs: 200 });
});

test("powerChoice gives the host's answer, and a menu it cannot read is an error, never false", async () => {
  for (const POWER of ["true", "false"]) await withHost(async (driver) => { assert.equal(await driver.powerChoice({ press: "Enter" }), POWER === "true"); }, { POWER });
  await withHost(async (driver) => { await assert.rejects(driver.powerChoice(), /what this system menu offers/); }, { POWER: "error" });
});

test("windowAt asks for whole pixels, and an unreadable program is an error, never null", async () => {
  await withHost(async (driver) => {
    assert.deepEqual(await driver.windowAt({ x: 10.6, y: 20.2 }), { id: 9, title: "11,20", app: "vault" });
    await assert.rejects(driver.windowAt({ x: 1, y: 1 }), /which program/);
  });
});

test("the banner starts no host by itself, follows the core and comes back with a new host", async () => {
  const seen = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "noyau-banner-")), "seen");
  const asked = () => (fs.existsSync(seen) ? fs.readFileSync(seen, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  const banners = () => asked().filter((q) => q.cmd === "banner").map(({ isShown, name }) => ({ isShown, name }));
  await withHost(async (driver) => {
    driver.banner({ name: "Ada" });
    driver.banner(null);
    driver.banner({ name: "Zoé" });
    assert.deepEqual(asked(), []);
    await driver.open(() => {});
    await driver.size();
    driver.banner(null);
    await driver.size();
    assert.deepEqual(banners(), [{ isShown: true, name: "Zoé" }, { isShown: false, name: undefined }]);
    driver.banner({ name: "Ada" });
    // This page read hangs: the host is replaced, and the next call shows the banner again.
    await driver.readPage();
    await driver.size();
    await driver.size();
    assert.deepEqual(banners().slice(2), [{ isShown: true, name: "Ada" }, { isShown: true, name: "Ada" }]);
    driver.close();
    driver.banner(null);
  }, { SEEN: seen, HANGS: "1" }, { pageTimeoutMs: 200 });
  fs.rmSync(path.dirname(seen), { recursive: true, force: true });
});

// Under WSL, a host that refuses to start as long as its environment has no desktop socket.
const WSL_HOST = `
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const q = JSON.parse(line);
  const desktop = process.env.WSL_INTEROP === "/run/WSL/2_interop";
  process.stdout.write(JSON.stringify(desktop ? { id: q.id, ok: true, result: { widthPx: 4, heightPx: 2 } } : { id: q.id, error: "services session (0)" }) + "\\n");
});
`;
const wslDriver = (options) => windowsDriver({ command: process.execPath, args: ["-e", WSL_HOST], wsl: { system32: os.tmpdir(), windowsPath: () => "\\\\wsl.localhost\\Ubuntu\\" }, ...options });

test("WSL started without a desktop: the socket that leads to it is used, else the person is told what to do", async () => {
  const session = async (command, env) => (env.WSL_INTEROP === "/run/WSL/2_interop" ? 1 : 0);
  const lost = wslDriver({ probeSession: session, sockets: () => ["/run/WSL/1_interop"] });
  await assert.rejects(lost.open(() => {}), { message: NO_DESKTOP, isForAgent: true });
  lost.close();
  const found = wslDriver({ probeSession: session, sockets: () => ["/run/WSL/1_interop", "/run/WSL/2_interop"] });
  try {
    await found.open(() => {});
    assert.deepEqual(await found.size(), { widthPx: 4, heightPx: 2 });
    assert.match(found.fileDialogHint, /wsl\.localhost/);
  } finally { found.close(); useDesktopSocket(""); }
});

test("a WSL host that fails for another reason keeps its own error", async () => {
  const driver = wslDriver({ probeSession: async () => 1, sockets: () => [] });
  await assert.rejects(driver.open(() => {}), /services session/);
  driver.close();
});

test("only a WSL install asks the host to refuse a program raised to administrator", async () => {
  const echo = `require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
    const q = JSON.parse(line);
    process.stdout.write(JSON.stringify(q.cmd === "init" && q.refuseElevated ? { id: q.id, error: "asked to refuse" } : { id: q.id, ok: true, result: { widthPx: 4, heightPx: 2 } }) + "\\n");
  });`;
  const native = windowsDriver({ command: process.execPath, args: ["-e", echo], wsl: null });
  await native.open(() => {});
  native.close();
  const inWsl = windowsDriver({ command: process.execPath, args: ["-e", echo], wsl: { system32: os.tmpdir(), windowsPath: () => "x" }, probeSession: async () => 1 });
  await assert.rejects(inWsl.open(() => {}), /asked to refuse/);
  inWsl.close();
});
