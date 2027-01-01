// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests that run anywhere: the driver talks to a scripted stand-in for windows-host.ps1.
import assert from "node:assert/strict";
import { test } from "node:test";
import { windowsDriver } from "./windows.js";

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

test("type sends one character at a time and stops when beforeEach throws", async () => {
  await withHost(async (driver) => {
    let count = 0;
    await assert.rejects(driver.type("abcdef", async () => { count += 1; if (count === 3) throw new Error("taken over"); }), /taken over/);
    assert.equal(count, 3);
  });
});

test("a failed check of the front window, the lock or the password field is an error, never a reassuring answer", () => withHost(async (driver) => {
  for (const check of ["windows", "isLocked", "isPasswordFocused"]) await assert.rejects(driver[check](), /no answer/, check);
}, { DEAF: "1" }));

test("powerChoice gives the host's answer, and a menu it cannot read is an error, never false", async () => {
  for (const POWER of ["true", "false"]) await withHost(async (driver) => { assert.equal(await driver.powerChoice({ press: "Enter" }), POWER === "true"); }, { POWER });
  await withHost(async (driver) => { await assert.rejects(driver.powerChoice(), /what this system menu offers/); }, { POWER: "error" });
});
