// SPDX-License-Identifier: AGPL-3.0-only
// What an action tells the agent about its effect, and what an ask must meet first.
import test from "node:test";
import assert from "node:assert/strict";
import { ScreenSession } from "./session.js";

const picture = (shade) => ({ widthPx: 64, heightPx: 36, data: Buffer.alloc(64 * 36 * 4, shade) });

async function open(t, over = {}) {
  const driver = {
    shade: 0, calls: [], reacts: true,
    open: async () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false,
    pointer: async () => ({ x: 1, y: 1 }), releaseAll: async () => {}, close: () => {}, isPasswordFocused: async () => false,
    // The pointer lights up what it is over: not an effect of the click.
    move: async () => { driver.shade = 50; },
    act(name) { driver.calls.push(name); if (driver.reacts) driver.shade = 200; },
    button: async (_name, isDown) => { if (!isDown) driver.act("button"); },
    press: async () => driver.act("press"), wheel: async () => driver.act("wheel"), type: async () => driver.act("type"),
    capture: async () => { driver.calls.push("capture"); return picture(driver.shade); },
    windows: async () => { driver.calls.push("windows"); return [{ id: 1, title: "Shop", app: "firefox", x: 0, y: 0, width: 1280, height: 800, isActive: true }]; },
    ...over,
  };
  const session = await new ScreenSession({ sessionId: "agent", driver, mode: "autonomous" }).start();
  t.after(() => session.close());
  return { driver, session, act: (action) => session.act("agent", action) };
}

const ACTIONS = { click: { type: "click", x: 10, y: 10 }, press: { type: "press", key: "Tab" }, scroll: { type: "scroll", deltaY: 300, x: 10, y: 10 }, drag: { type: "drag", from: { x: 1, y: 1 }, to: { x: 90, y: 90 } } };

test("no picture is taken between the last check of the front window and the key", async (t) => {
  const { driver, act } = await open(t);
  driver.calls.length = 0;
  await act(ACTIONS.press);
  const press = driver.calls.indexOf("press");
  assert.ok(press > 0);
  assert.equal(driver.calls.slice(0, press).at(-1), "windows");
});
