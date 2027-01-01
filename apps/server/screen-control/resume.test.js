// SPDX-License-Identifier: AGPL-3.0-only
// After the person had the screen, the agent goes on from what they left: it looks first, and is told what changed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ScreenControl } from "./manager.js";

const AGENT = "noyau-agent-one";
const LOOK_FIRST = /The person had the screen since your last look/;
const CLICK = { type: "click", x: 10, y: 10 };

function fakeDriver() {
  const driver = {
    calls: [], title: "Basket", shade: 0,
    page: { title: "Basket", url: "https://shop.example/basket", text: "Basket", controls: [{ tag: "input", type: "text", label: "Email", x: 100, y: 200, width: 200, height: 24 }, { tag: "button", type: "", label: "Continue", x: 100, y: 300, width: 100, height: 30 }] },
    open: async () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }),
    releaseAll: async () => {}, close: () => {}, isPasswordFocused: async () => false, move: async () => {}, focusWindow: async () => true,
    capture: async (area) => { driver.shade = 200 - driver.shade; const widthPx = area?.width || 64; const heightPx = area?.height || 36; return { widthPx, heightPx, data: Buffer.alloc(widthPx * heightPx * 4, driver.shade) }; },
    button: async (_name, isDown) => { if (isDown) driver.calls.push("click"); },
    press: async (key) => { driver.calls.push(`press ${key}`); },
    type: async (text, check) => { for (const char of text) { await check?.(); driver.calls.push(char); await driver.onChar?.(char); } },
    windows: async () => [{ id: 1, title: driver.title, app: "firefox", x: 0, y: 0, width: 1280, height: 800, isActive: true }],
    readPage: async () => driver.page, readValueAt: async () => "",
  };
  return driver;
}

async function setup(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "screen-resume-"));
  const driver = fakeDriver();
  const clock = { nowMs: 1_000_000, isFrozen: false };
  const opened = [];
  const screenControl = new ScreenControl({
    dataDir, presenceCheckMs: 0, now: () => (clock.isFrozen ? clock.nowMs : Date.now()), isEnabled: () => true, getMode: () => "autonomous", isMasterOn: () => true, canRequest: () => true,
    openPage: async (_id, url) => { opened.push(url); return new URL(url).origin; }, pick: () => ({ driver, reason: null }),
  });
  t.after(async () => { await screenControl.closeAll(); await fs.rm(dataDir, { recursive: true, force: true }); });
  const session = await screenControl.acquire(AGENT);
  const handOver = (note) => { session.setController("user"); session.setController("agent", { note }); session.graceUntilMs = 0; };
  return { driver, screenControl, session, opened, clock, handOver, act: (action) => session.act("agent", action) };
}

test("nothing is clicked, typed, pressed or opened again before the agent has looked at what the person left", async (t) => {
  const { driver, session, opened, handOver, act } = await setup(t);
  await act(CLICK);
  handOver();
  driver.calls.length = 0;
  for (const action of [CLICK, { type: "type", text: "a" }, { type: "press", key: "Tab" }, { type: "scroll", deltaY: 100 }, { type: "open", url: "https://shop.example/" }]) await assert.rejects(act(action), LOOK_FIRST, action.type);
  await assert.rejects(session.fillSecretAt(null, "hunter2"), LOOK_FIRST);
  assert.deepEqual([driver.calls, opened], [[], []]);
  await session.screenshot();
  await act(CLICK);
  assert.deepEqual(driver.calls, ["click"]);
});
