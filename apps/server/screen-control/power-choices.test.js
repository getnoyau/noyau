// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ScreenSession } from "./session.js";

const shop = { id: 1, title: "Shop", app: "google-chrome", x: 0, y: 0, width: 1280, height: 800, isActive: true };
const CARD = /confirmation first \(system\)/;

async function sessionOn(t, { windows = [], ...driver } = {}) {
  const sent = [];
  const session = await new ScreenSession({ sessionId: "noyau-agent-power", mode: "autonomous", driver: {
    open: async () => {}, close: () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, isPasswordFocused: async () => false,
    pointer: async () => ({ x: 10, y: 10 }), move: async () => {}, button: async (_name, isDown) => { if (isDown) sent.push("button"); }, wheel: async () => { sent.push("wheel"); },
    press: async (key) => { sent.push(key); }, type: async (text) => { sent.push(text); }, releaseAll: async () => {}, windows: typeof windows === "function" ? windows : async () => windows, focusWindow: async () => true, ...driver,
  } }).start();
  t.after(() => session.close());
  return { session, sent };
}
const PRESSING = [{ type: "click", x: 5, y: 5 }, { type: "press", key: "Enter" }, { type: "press", key: "Space" }, { type: "press", key: "Shift+Escape" }, { type: "type", text: "a" }, { type: "drag", from: { x: 1, y: 1 }, to: { x: 9, y: 9 } }];

test("while the system offers to shut down or log out, every press asks for the card, whatever window is listed", async (t) => {
  for (const windows of [[], [shop]]) {
    const { session, sent } = await sessionOn(t, { windows, powerChoice: async () => true });
    for (const action of PRESSING) await assert.rejects(session.act("agent", action), CARD, JSON.stringify(action));
    assert.deepEqual(sent, []);
  }
});

const terminal = { ...shop, title: "Terminal", app: "gnome-terminal-server" };
const OFF_LIMITS = /^Error: The window in front, or the one under this point, is off limits for agents/;

test("over a window that is off limits, Escape passes only when the choice surely has the keyboard, and nothing else does", async (t) => {
  const unreadable = async () => { throw new Error("no answer"); };
  let looks = 0;
  const cases = [
    [{ powerTakesKeyboard: true, powerChoice: async () => true }, ["Escape"]],
    // On Windows a dialog can stay on the screen behind the terminal.
    [{ powerChoice: async () => true }, []],
    // The dialog that the previous Escape closed is still fading out.
    [{ powerTakesKeyboard: true, powerChoice: async () => (looks += 1) === 1 }, []],
    [{ powerTakesKeyboard: true, powerChoice: async () => false }, []], [{ powerTakesKeyboard: true, powerChoice: unreadable }, []], [{ powerTakesKeyboard: true }, []],
  ];
  for (const [driver, expected] of cases) {
    const { session, sent } = await sessionOn(t, { windows: [terminal], ...driver });
    const escape = session.act("agent", { type: "press", key: "Escape" });
    await (expected.length ? escape : assert.rejects(escape, OFF_LIMITS));
    for (const action of [{ type: "press", key: "Enter" }, { type: "press", key: "Shift+Escape" }, { type: "click", x: 5, y: 5 }]) await assert.rejects(session.act("agent", action), OFF_LIMITS);
    assert.deepEqual(sent, expected);
  }
});

test("a surface that cannot be read asks for the card; one that offers nothing, or a driver without the check, does not", async (t) => {
  for (const powerChoice of [async () => { throw new Error("no answer"); }, async () => undefined]) {
    const { session, sent } = await sessionOn(t, { windows: [shop], powerChoice });
    await assert.rejects(session.act("agent", { type: "press", key: "Enter" }), CARD);
    assert.deepEqual(sent, []);
  }
  for (const powerChoice of [async () => false, undefined]) {
    const { session, sent } = await sessionOn(t, { windows: [shop], powerChoice });
    await session.act("agent", { type: "press", key: "Enter" });
    assert.deepEqual(sent, ["Enter"]);
  }
});
