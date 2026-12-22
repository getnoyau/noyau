// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ScreenSession } from "./session.js";

const editor = { id: 1, title: "Notes", app: "xed", x: 0, y: 0, width: 1280, height: 800, isActive: true };
const dialog = (id = 9, more = {}) => ({ id, title: "Log out", app: "Mate-session", x: 400, y: 300, width: 400, height: 200, isActive: true, ...more });
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const click = { type: "click", x: 5, y: 5 };
const CLOSED = /Noyau closed it\. This action was not done/;

// A desktop whose menu entry opens a log out dialog a moment after the click; Escape closes it.
async function desktopOn(t, { opensAfterMs = 100, asksPowerInWindows = true, isDeaf = false, isListedActive = true, onFocus = () => {}, ...driver } = {}) {
  const desktop = { sent: [], windows: [editor], opens: true };
  const open = () => { desktop.windows = [dialog(9, { isActive: isListedActive }), { ...editor, isActive: !isListedActive }]; };
  const session = await new ScreenSession({ sessionId: "noyau-agent-guard", mode: "autonomous", driver: {
    asksPowerInWindows, open: async () => {}, close: () => { desktop.sent.push("driver closed"); }, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, isPasswordFocused: async () => false,
    pointer: async () => ({ x: 10, y: 10 }), move: async () => {}, wheel: async () => {}, releaseAll: async () => {},
    button: async (_name, isDown) => { if (!isDown) return; desktop.sent.push("button"); if (desktop.opens) setTimeout(open, opensAfterMs); },
    press: async (key) => { desktop.sent.push(key); if (key === "Escape" && !isDeaf) desktop.windows = [editor]; },
    type: async (text) => { desktop.sent.push(text); }, windows: async () => desktop.windows, focusWindow: async (id) => { desktop.sent.push(`focus ${id}`); onFocus(desktop, session); return true; }, ...driver,
  } }).start();
  t.after(() => session.close());
  return { desktop, session, open, steps: () => session.steps.map((step) => step.action) };
}
const approve = (session) => session.confirmations.settle(session.confirmations.request("system", "Log out").id, true);

test("a log out dialog that the agent opened without approval is closed, and its next action says so, once", async (t) => {
  const { desktop, session, steps } = await desktopOn(t);
  await session.act("agent", click);
  await pause(1300);
  assert.deepEqual(desktop.sent, ["button", "Escape"]);
  assert.ok(steps().includes("power-closed"));
  desktop.opens = false;
  await assert.rejects(session.act("agent", { type: "press", key: "Enter" }), (error) => CLOSED.test(error.message) && error.statusCode === 409);
  await session.act("agent", { type: "press", key: "Enter" });
  assert.deepEqual(desktop.sent, ["button", "Escape", "Enter"]);
});

test("the dialog is brought to the front first when another window has the keyboard", async (t) => {
  const { desktop, session } = await desktopOn(t, { isListedActive: false });
  await session.act("agent", click);
  await pause(1300);
  assert.deepEqual(desktop.sent, ["button", "focus 9", "Escape"]);
});

test("no Escape when the dialog is gone, or a person has the screen, by the time it is brought to the front", async (t) => {
  for (const onFocus of [(desktop) => { desktop.windows = [editor]; }, (_desktop, session) => session.setController("user", { takenBy: "input" })]) {
    const { desktop, session } = await desktopOn(t, { isListedActive: false, onFocus });
    await session.act("agent", click);
    await pause(1300);
    assert.deepEqual(desktop.sent, ["button", "focus 9"]);
  }
});

test("an agent that lets the screen go right after its click leaves no dialog behind", async (t) => {
  const { desktop, session } = await desktopOn(t, { opensAfterMs: 700 });
  await session.act("agent", click);
  await session.close();
  assert.deepEqual(desktop.sent, ["button", "Escape", "driver closed"]);
});

test("the screen let go in the middle of an action: said at once, then nothing is asked of a closed driver", async (t) => {
  for (const [name, act] of [["an action", (session) => session.act("agent", { type: "type", text: "abc" })], ["a secret", (session) => session.fillSecretAt(null, "abc")]]) {
    const calls = [];
    const heard = [];
    const { session } = await desktopOn(t, { type: async (_text, beforeEach) => { for (let index = 0; index < 20; index += 1) { await beforeEach?.(); await pause(50); } } });
    for (const [method, work] of Object.entries(session.driver)) if (typeof work === "function") session.driver[method] = (...args) => { calls.push(method); return work(...args); };
    session.subscribers.set((event) => { heard.push([event, calls.includes("close")]); }, {});
    const running = act(session).catch((error) => error.statusCode);
    await pause(300);
    const startedMs = Date.now();
    const closing = session.close();
    assert.deepEqual(heard.at(-1), ["closed", false], name);
    assert.ok(Date.now() - startedMs < 50, name);
    await closing;
    assert.equal(await running, 409, name);
    calls.length = 0;
    await pause(1200);
    assert.deepEqual(calls, [], `${name}: nothing after close()`);
  }
});

test("a person's key during the last look leaves them the dialog, a mouse still moving does not", async (t) => {
  for (const [kind, expected] of [["key", ["button", "driver closed"]], ["motion", ["button", "Escape", "driver closed"]]]) {
    const { desktop, session } = await desktopOn(t, { opensAfterMs: 700 });
    await session.act("agent", click);
    const closing = session.close();
    for (let count = 0; count < 8; count += 1) session.physicalInput(kind);
    await closing;
    assert.deepEqual(desktop.sent, expected, kind);
  }
});

test("a dialog that the founder approved, or that was there before, stays open", async (t) => {
  const approved = await desktopOn(t);
  approve(approved.session);
  await approved.session.act("agent", { ...click, intent: "system" });
  await pause(1300);
  assert.deepEqual(approved.desktop.sent, ["button"]);

  const before = await desktopOn(t);
  before.open();
  await assert.rejects(before.session.act("agent", click), /confirmation first \(system\)/);
  await pause(1300);
  assert.deepEqual(before.desktop.sent, []);
});

test("once a person has the screen, the dialog is theirs", async (t) => {
  const { desktop, session } = await desktopOn(t);
  await session.act("agent", click);
  session.setController("user", { takenBy: "input" });
  await pause(1300);
  assert.deepEqual(desktop.sent, ["button"]);
});

test("a dialog that ignores Escape is tried three times, then the agent is told to close it, and may", async (t) => {
  const { desktop, session, steps } = await desktopOn(t, { isDeaf: true });
  await session.act("agent", click);
  await pause(2200);
  assert.ok(desktop.sent.filter((key) => key === "Escape").length >= 3);
  assert.ok(steps().includes("power-not-closed"));
  await assert.rejects(session.act("agent", { type: "press", key: "Enter" }), /could not close it.*press Escape now/);
  await session.act("agent", { type: "press", key: "Escape" });
});

test("a system that does not ask in a window is never polled", async (t) => {
  const { desktop, session } = await desktopOn(t, { asksPowerInWindows: false });
  await session.act("agent", click);
  await pause(900);
  assert.deepEqual(desktop.sent, ["button"]);
});
