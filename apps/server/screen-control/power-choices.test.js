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
    press: async (key) => { sent.push(key); }, type: async (text) => { sent.push(text); }, releaseAll: async () => {}, windows: async () => windows, focusWindow: async () => true, ...driver,
  } }).start();
  t.after(() => session.close());
  return { session, sent };
}
const approve = (session) => session.confirmations.settle(session.confirmations.request("system", "Log out").id, true);
const PRESSING = [{ type: "click", x: 5, y: 5 }, { type: "press", key: "Enter" }, { type: "press", key: "Space" }, { type: "press", key: "Shift+Escape" }, { type: "type", text: "a" }, { type: "drag", from: { x: 1, y: 1 }, to: { x: 9, y: 9 } }];

test("while the system offers to shut down or log out, every press asks for the card, whatever window is listed", async (t) => {
  for (const windows of [[], [shop]]) {
    const { session, sent } = await sessionOn(t, { windows, powerChoice: async () => true });
    for (const action of PRESSING) await assert.rejects(session.act("agent", action), CARD, JSON.stringify(action));
    assert.deepEqual(sent, []);
  }
});

test("Escape cancels without a card, and looking or scrolling asks nothing", async (t) => {
  const { session, sent } = await sessionOn(t, { windows: [shop], powerChoice: async () => true });
  for (const action of [{ type: "press", key: "Escape" }, { type: "press", key: "Esc" }, { type: "scroll", deltaY: 100, x: 5, y: 5 }, { type: "windows" }]) await session.act("agent", action);
  assert.deepEqual(sent, ["Escape", "Esc", "wheel"]);
});

test("one approval lets one press through", async (t) => {
  const { session, sent } = await sessionOn(t, { powerChoice: async () => true });
  approve(session);
  await session.act("agent", { type: "press", key: "Enter", intent: "system" });
  await assert.rejects(session.act("agent", { type: "press", key: "Enter", intent: "system" }), CARD);
  assert.deepEqual(sent, ["Enter"]);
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

test("the search offers it only once the words are typed: Enter in the same text is stopped, or uses the approval", async (t) => {
  const searching = () => { const sent = []; return { sent, type: async (text) => { sent.push(text); }, powerChoice: async () => sent.includes("power off") }; };
  const refused = searching();
  const first = await sessionOn(t, refused);
  await assert.rejects(first.session.act("agent", { type: "type", text: "power off\n" }), (error) => CARD.test(error.message) && /Enter was not pressed/.test(error.message) && error.statusCode === 403);
  assert.deepEqual(refused.sent, ["power off"]);
  for (const intent of ["system", undefined]) {
    const allowed = searching();
    const { session } = await sessionOn(t, allowed);
    approve(session);
    await session.act("agent", { type: "type", text: "power off\n", intent });
    assert.deepEqual(allowed.sent, ["power off", "\n"], String(intent));
    assert.equal(session.confirmations.isApproved("system"), false, "used once");
  }
});

test("a desktop that asks in a window of its session manager gets the same card", async (t) => {
  for (const app of ["Xfce4-session", "xfce4-session-logout", "Mate-session", "mate-session-save", "Cinnamon-session-quit", "ksmserver-logout-greeter", "lxqt-leave", "lxsession-logout"]) {
    const { session, sent } = await sessionOn(t, { windows: [{ ...shop, title: "Abmelden", app }] });
    await assert.rejects(session.act("agent", { type: "press", key: "Enter" }), CARD, app);
    await session.act("agent", { type: "press", key: "Escape" });
    assert.deepEqual(sent, ["Escape"], app);
  }
  const { session, sent } = await sessionOn(t, { windows: [{ ...shop, app: "mate-sessions" }] });
  await session.act("agent", { type: "press", key: "Enter" });
  assert.deepEqual(sent, ["Enter"]);
});

test("a shortcut that logs out asks before it is pressed: the usual ones always, the person's own through the driver", async (t) => {
  const asked = [];
  const { session, sent } = await sessionOn(t, { windows: [shop], powerChoice: async (input) => { asked.push(input); return input.press === "Meta+F12"; } });
  for (const key of ["Control+Alt+Delete", "Alt+Ctrl+Del", "Control+Alt+Shift+Delete", "Control+Alt+Backspace", "Meta+F12"]) await assert.rejects(session.act("agent", { type: "press", key }), CARD, key);
  assert.deepEqual(asked, [{ press: "Meta+F12" }]);
  for (const action of [{ type: "press", key: "Control+Delete" }, { type: "press", key: "Delete" }, { type: "click", x: 5, y: 5 }]) await session.act("agent", action);
  assert.deepEqual(asked.slice(1), [{ press: "Control+Delete" }, { press: "Delete" }, {}]);
  assert.deepEqual(sent, ["Control+Delete", "Delete", "button"]);
  const bare = await sessionOn(t, { windows: [shop] });
  await assert.rejects(bare.session.act("agent", { type: "press", key: "Control+Alt+Delete" }), CARD, "without the driver's check too");
});
