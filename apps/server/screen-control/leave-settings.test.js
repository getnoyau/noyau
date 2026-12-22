// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ScreenSession } from "./session.js";

const settings = { id: 7, title: "Settings", app: "gnome-control-center", x: 0, y: 0, width: 640, height: 800, isActive: true };
const shop = { id: 1, title: "Shop", app: "firefox", x: 640, y: 0, width: 640, height: 800, isActive: false };
const CARD = /confirmation first \(system\)/;

async function sessionOn(t, { windows = [settings, shop], panel = "system", isReadable = true, ...extra } = {}, options = {}) {
  const sent = [];
  const state = { windows, panel };
  const session = await new ScreenSession({ sessionId: "noyau-agent-leave", mode: "autonomous", ...options, driver: {
    open: async () => {}, close: () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, isPasswordFocused: async () => false,
    pointer: async () => ({ x: 10, y: 10 }), move: async () => {}, button: async (_name, isDown) => { if (isDown) sent.push("button"); }, wheel: async () => {},
    press: async (key) => { sent.push(key); }, type: async (text) => { sent.push(text); }, releaseAll: async () => {}, windows: async () => { if (!isReadable) throw new Error("no answer"); return state.windows; }, focusWindow: async () => true,
    settingsPanel: async () => state.panel, ...extra,
  } }).start();
  t.after(() => session.close());
  return { session, sent, state, leaves: () => session.steps.filter((step) => step.action === "leave").map((step) => step.key) };
}
const press = (key, more = {}) => ({ type: "press", key, ...more });

test("Alt+F4 leaves a page that asks for the card, and is logged", async (t) => {
  const { session, sent, leaves } = await sessionOn(t);
  await session.act("agent", press("Alt+F4"));
  assert.deepEqual(sent, ["Alt+F4"]);
  assert.deepEqual(leaves(), ["Alt+F4"]);
});

test("Super alone leaves it too where the launcher becomes the front window, and only there", async (t) => {
  const { session, sent, leaves } = await sessionOn(t, { isLauncherInFront: true });
  for (const key of ["Control+Meta", "Meta+l", "Meta+Meta"]) await assert.rejects(session.act("agent", press(key)), CARD, key);
  await session.act("agent", press("Super"));
  assert.deepEqual([sent, leaves()], [["Super"], ["Meta"]]);
  const gnome = await sessionOn(t);
  await assert.rejects(gnome.session.act("agent", press("Super")), CARD);
});

test("the key is not pressed when another window came in front during the checks", async (t) => {
  for (const [name, after] of [["another window", [{ ...shop, isActive: true }]], ["none", [{ ...settings, isActive: false }]]]) {
    const { session, sent, state, leaves } = await sessionOn(t, { powerChoice: async () => { state.windows = after; return false; } });
    await assert.rejects(session.act("agent", press("Alt+F4")), (error) => error.statusCode === 409 && /not in front any more/.test(error.message), name);
    assert.deepEqual([sent, leaves()], [[], []], name);
  }
});

test("nothing else passes: other chords, Enter, Space, Escape, typing, clicks beside the page, a declared intent", async (t) => {
  const { session, sent, leaves } = await sessionOn(t);
  const refused = [...["Enter", "Space", "Tab", "Escape", "ArrowDown", "a", "F4", "Alt+Tab", "Alt+F5", "Alt+Shift+F4", "Control+Alt+F4", "Super", "Control+Meta", "Meta+Meta", "Meta+l"].map((key) => press(key)),
    { type: "type", text: "a" }, { type: "click", x: 900, y: 10 }, { type: "click", x: 5, y: 5 }, press("Alt+F4", { intent: "system" }), press("Meta", { intent: "none" })];
  for (const action of refused) await assert.rejects(session.act("agent", action), CARD, JSON.stringify(action));
  assert.deepEqual([sent, leaves()], [[], []]);
});

test("the same key again on the same window asks; it is free again once another window was used", async (t) => {
  const { session, sent, state } = await sessionOn(t);
  await session.act("agent", press("Alt+F4"));
  await assert.rejects(session.act("agent", press("Alt+F4")), CARD);
  state.windows = [{ ...shop, isActive: true }, { ...settings, isActive: false }];
  await session.act("agent", press("Tab"));
  state.windows = [settings, shop];
  await session.act("agent", press("Alt+F4"));
  assert.deepEqual(sent, ["Alt+F4", "Tab", "Alt+F4"]);
});

test("an unidentified page, a page to pay or to delete an account, an unreadable front window and a power choice keep their rule", async (t) => {
  const unknown = await sessionOn(t, { panel: null });
  await assert.rejects(unknown.session.act("agent", press("Alt+F4")), (error) => CARD.test(error.message) && /focus another window/.test(error.message) && !/press Alt\+F4/.test(error.message));
  for (const title of ["Delete your account", "Payment"]) {
    const { session, sent } = await sessionOn(t, { windows: [{ ...settings, title }] });
    await assert.rejects(session.act("agent", press("Alt+F4")), /confirmation first/, title);
    assert.deepEqual(sent, []);
  }
  const shopPaying = await sessionOn(t, { windows: [{ ...shop, title: "Checkout", isActive: true }] });
  await assert.rejects(shopPaying.session.act("agent", press("Alt+F4")), (error) => /first \(pay\)/.test(error.message) && !/To leave/.test(error.message));
  const blind = await sessionOn(t, { isReadable: false });
  await assert.rejects(blind.session.act("agent", press("Alt+F4")), { statusCode: 503 });
  const power = await sessionOn(t, { powerChoice: async () => true });
  await assert.rejects(power.session.act("agent", press("Alt+F4")), CARD);
  for (const { sent } of [unknown, shopPaying, blind, power]) assert.deepEqual(sent, []);
});

test("the refusal says how to leave, and only on such a page", async (t) => {
  const { session, state } = await sessionOn(t);
  await assert.rejects(session.act("agent", press("Enter")), /To leave this settings page instead, no confirmation is needed: focus another window .*, or press Alt\+F4\./);
  state.windows = [{ ...shop, isActive: true, title: "Checkout" }];
  await assert.rejects(session.act("agent", press("Enter")), (error) => !/To leave/.test(error.message));
});

test("supervised: the announcement counts as one leave, not two", async (t) => {
  const { session, sent, leaves } = await sessionOn(t, {}, { mode: "supervised" });
  session.planApproved = true;
  await session.act("agent", press("Alt+F4"));
  assert.deepEqual([sent, leaves()], [["Alt+F4"], ["Alt+F4"]]);
});
