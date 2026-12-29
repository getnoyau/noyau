// SPDX-License-Identifier: AGPL-3.0-only
// The Windows host refuses input by itself after the stop shortcut: once the person lets the agent go on, the next screen
// must be a new host, never the one that latched.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { windowsDriver } from "./drivers/windows.js";
import { ScreenControl } from "./manager.js";

const AGENT = "noyau-agent-one";
// A host that latches like the real one: nothing clears it but a new process. It hears the chord on the command in argv.
const HOST = `
let isStopped = false;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const q = JSON.parse(line);
  const say = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
  if (q.cmd === process.argv[1]) { isStopped = true; say({ event: "input", kind: "stop" }); }
  if (isStopped && q.cmd === "move") return say({ id: q.id, error: "stop latch" });
  const results = { size: { widthPx: 4, heightPx: 2 }, locked: false, pointer: { x: process.pid, y: 0 } };
  say({ id: q.id, ok: true, result: results[q.cmd] ?? "" });
});
`;

async function setup(t, chords) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "screen-latch-"));
  const drivers = [];
  let onOpening = () => {};
  const screenControl = new ScreenControl({
    dataDir, presenceCheckMs: 0, isEnabled: () => true, isMasterOn: () => true, canRequest: () => true,
    pick: () => {
      const driver = windowsDriver({ command: process.execPath, args: ["-e", HOST, chords[drivers.length] || "never"], wsl: null });
      const { size } = driver;
      drivers.push({ ...driver, size: async () => { const screen = await size(); onOpening(); return screen; } });
      return { driver: drivers.at(-1), reason: null };
    },
  });
  t.after(async () => { await screenControl.closeAll(); await fs.rm(dataDir, { recursive: true, force: true }); });
  // Lets the agent go on, whether Stop turns the screen off (turned on again above) or pauses the agent.
  const resume = () => screenControl.resume?.(AGENT);
  return { screenControl, drivers, resume, whileOpening: (run) => { onOpening = run; } };
}

const hostOf = async (session) => (await session.driver.pointer()).x;

test("after the stop shortcut and a resume, the agent gets a new host that accepts input", async (t) => {
  const { screenControl, resume } = await setup(t, ["pointer"]);
  const session = await screenControl.acquire(AGENT);
  const latched = await hostOf(session);
  assert.equal(session.isClosed, true);
  await resume();
  const next = await screenControl.acquire(AGENT);
  assert.notEqual(next, session);
  assert.notEqual(await hostOf(next), latched);
  await next.driver.move({ x: 1, y: 1 });
});

test("a stop shortcut heard while the screen opens never leaves its host behind, even resumed at once", async (t) => {
  const { screenControl, drivers, resume, whileOpening } = await setup(t, ["size"]);
  whileOpening(() => { void resume(); });
  await assert.rejects(screenControl.acquire(AGENT), /stop shortcut|paused|stopped/i);
  whileOpening(() => {});
  await resume();
  const next = await screenControl.acquire(AGENT);
  assert.equal(drivers.length, 2);
  await next.driver.move({ x: 1, y: 1 });
});
