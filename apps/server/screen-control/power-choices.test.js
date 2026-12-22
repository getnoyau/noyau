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

test("Escape cancels it whatever page is below, a declared intent or not, and uses up no approval", async (t) => {
  const pages = [["settings", { ...shop, title: "Settings", app: "gnome-control-center" }], ["pay", { ...shop, title: "Checkout" }], ["delete", { ...shop, title: "Delete your account" }]];
  const logOut = { ...shop, id: 2, app: "Mate-session", isActive: false };
  const unreadable = async () => { throw new Error("no answer"); };
  for (const [name, page] of pages) {
    const settingsPanel = async () => "privacy";
    for (const [surface, driver] of [["shell", { windows: [page], powerChoice: async () => true }], ["unreadable", { windows: [page], powerChoice: unreadable }], ["window", { windows: [logOut, page] }]]) {
      const { session, sent } = await sessionOn(t, { settingsPanel, ...driver });
      for (const key of ["Shift+Escape", "Enter", "Alt+F4"]) await assert.rejects(session.act("agent", { type: "press", key }), /confirmation first/, `${name}, ${surface}: ${key}`);
      approve(session);
      for (const intent of [undefined, "system", "pay"]) await session.act("agent", { type: "press", key: "Escape", intent });
      assert.deepEqual(sent, ["Escape", "Escape", "Escape"], `${name}, ${surface}`);
      assert.equal(session.confirmations.isApproved("system"), true, "the approval is still there");
    }
    for (const powerChoice of [async () => false, undefined]) {
      const { session, sent } = await sessionOn(t, { windows: [page], settingsPanel, powerChoice });
      await assert.rejects(session.act("agent", { type: "press", key: "Escape" }), /confirmation first/, `${name}: nothing to cancel`);
      assert.deepEqual(sent, []);
    }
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

test("with a terminal in front, Escape does not go there for a log out dialog beside it: the refusal says how to close it", async (t) => {
  for (const app of ["Mate-session", "Cinnamon-session-quit.py", "lxqt-leave"]) {
    let frontId = terminal.id;
    const { session, sent } = await sessionOn(t, {
      windows: async () => [{ ...terminal, isActive: frontId === terminal.id }, { ...terminal, id: 2, title: "Log out", app, isActive: frontId === 2 }],
      focusWindow: async (id) => { frontId = id; return true; }, powerTakesKeyboard: true, powerChoice: async () => false,
    });
    await assert.rejects(session.act("agent", { type: "press", key: "Escape" }), (error) => OFF_LIMITS.test(String(error)) && /run focus 2, then press Escape: neither needs a confirmation\.$/.test(error.message), app);
    assert.deepEqual(sent, [], app);
    await session.act("agent", { type: "focus", id: 2 });
    await session.act("agent", { type: "press", key: "Escape" });
    assert.deepEqual(sent, ["Escape"], app);
  }
  // Not the active window, but the driver saw that it holds the keyboard.
  const grabbing = { ...terminal, id: 2, title: "Log out", app: "Xfce4-session", isActive: false, takesKeyboard: true };
  for (const [change, expected] of [[{}, ["Escape"]], [{ takesKeyboard: undefined }, []], [{ isMinimized: true }, []], [{ app: "Shop" }, []]]) {
    const { session, sent } = await sessionOn(t, { windows: [terminal, { ...grabbing, ...change }] });
    const escape = session.act("agent", { type: "press", key: "Escape" });
    await (expected.length ? escape : assert.rejects(escape, OFF_LIMITS));
    assert.deepEqual(sent, expected);
  }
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
  await assert.rejects(first.session.act("agent", { type: "type", text: "power off\n" }), (error) => CARD.test(error.message) && error.message.startsWith(String.raw`Typing stopped: "power off" was typed, "\n" and what follows was not.`) && error.statusCode === 403);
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

test("everything after an Enter of a typed text is judged when its turn comes: what that Enter opened is seen, once it shows", async (t) => {
  // Opened by the first Enter, 150 ms later: by the system, or as a window of the desktop.
  const cases = ["x\n\n\n", "x\n ", "x\nu", "x\n\t ", "x\n\t\n", `x\n${"long words ".repeat(5)}`].flatMap((text) => [["system", text], ["window", text]]);
  for (const [name, text] of cases) {
    const sent = [];
    let isOpen = false;
    const { session } = await sessionOn(t, {
      paste: async (part) => { sent.push(part); }, type: async (part) => { sent.push(part); if (part === "\n") setTimeout(() => { isOpen = true; }, 150); },
      windows: async () => (isOpen && name === "window" ? [shop, { ...shop, id: 2, app: "Xfce4-session", isActive: false }] : [shop]),
      ...(name === "system" ? { powerChoice: async () => isOpen } : {}),
    });
    await assert.rejects(session.act("agent", { type: "type", text }), (error) => CARD.test(error.message) && error.message.startsWith(`Typing stopped: ${JSON.stringify("x\n")} was typed, ${JSON.stringify(text.slice(2, 42))} and what follows was not.`), `${name} ${JSON.stringify(text)}`);
    assert.deepEqual(sent, ["x", "\n"], `${name} ${JSON.stringify(text)}`);
  }
});

test("an approval declared with a text is for its first Enter only", async (t) => {
  const { session, sent } = await sessionOn(t, { powerChoice: async () => true });
  approve(session);
  await assert.rejects(session.act("agent", { type: "type", text: "a\n\n", intent: "system" }), /Typing stopped/);
  assert.deepEqual(sent, ["a", "\n"]);
  approve(session);
  await assert.rejects(session.act("agent", { type: "type", text: "\nuu", intent: "system" }), /Typing stopped/, "letters are several presses");
  assert.deepEqual(sent, ["a", "\n", "\n"]);
});

test("an approval declared with a text is used up by its Enter, once the search has finished, and not by a text that stops before", async (t) => {
  const order = [];
  const { session } = await sessionOn(t, { type: async (text) => { order.push(text); }, powerChoice: async () => { if (!order.length) return false; await new Promise((resolve) => { setTimeout(resolve, 200); }); order.push("search finished"); return true; } });
  approve(session);
  await session.act("agent", { type: "type", text: "power off\n", intent: "system" });
  assert.deepEqual(order, ["power off", "search finished", "\n"]);
  assert.equal(session.confirmations.isApproved("system"), false, "used once");

  const failing = await sessionOn(t, { type: async (text) => { failing.sent.push(text); throw new Error("the keyboard is gone"); }, powerChoice: async () => false });
  approve(failing.session);
  await assert.rejects(failing.session.act("agent", { type: "type", text: "power off\n", intent: "system" }), /keyboard is gone/);
  assert.deepEqual(failing.sent, ["power off"]);
  assert.equal(failing.session.confirmations.isApproved("system"), true, "the Enter never went out");
});

test("a screenshot taken while the text is typed leaves its approval for one Enter, used once", async (t) => {
  let isTyped = false;
  const { session, sent } = await sessionOn(t, {
    powerChoice: async () => isTyped,
    type: async (text) => { sent.push(text); if (text !== "\n") { await session.assertNotDenied(); await session.assertNotDenied({ type: "press", key: "F5" }, null, { isRehearsal: true }); } isTyped = true; },
  });
  approve(session);
  await session.act("agent", { type: "type", text: "power off\n", intent: "system" });
  assert.deepEqual(sent, ["power off", "\n"]);
  assert.equal(session.confirmations.isApproved("system"), false, "used once");
  assert.equal(session.isSystemApproved, true, "the dialog it opens is an approved one");
});

test("a log out dialog counts even when another window is said to be the active one", async (t) => {
  const { session, sent } = await sessionOn(t, { windows: [{ ...shop, id: 2, app: "Xfce4-session", isActive: false }, shop] });
  await assert.rejects(session.act("agent", { type: "press", key: "Enter" }), CARD);
  assert.deepEqual(sent, []);
  const reduced = await sessionOn(t, { windows: [shop, { ...shop, id: 2, app: "lxqt-leave", isActive: false, isMinimized: true }] });
  await reduced.session.act("agent", { type: "press", key: "Enter" });
  assert.deepEqual(reduced.sent, ["Enter"]);
});

test("a desktop that asks in a window of its session manager gets the same card", async (t) => {
  for (const app of ["Xfce4-session", "xfce4-session-logout", "Xfce4-session-logout", "Mate-session", "Cinnamon-session-quit.py", "ksmserver-logout-greeter", "lxqt-leave", "lxsession-logout"]) {
    const { session, sent } = await sessionOn(t, { windows: [{ ...shop, title: "Abmelden", app }] });
    await assert.rejects(session.act("agent", { type: "press", key: "Enter" }), (error) => CARD.test(error.message) && /press Escape now/.test(error.message), app);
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
  assert.deepEqual([...new Set(asked.map(({ press }) => press))], ["Control+Alt+Delete", "Alt+Ctrl+Del", "Control+Alt+Shift+Delete", "Control+Alt+Backspace", "Meta+F12"]);
  await assert.rejects(session.act("agent", { type: "press", key: "Control+Alt+Delete" }), (error) => !/press Escape now/.test(error.message), "nothing is open yet");
  asked.length = 0;
  for (const action of [{ type: "press", key: "Control+Delete" }, { type: "press", key: "Delete" }, { type: "click", x: 5, y: 5 }]) await session.act("agent", action);
  assert.deepEqual(asked, [{ press: "Control+Delete" }, { press: "Delete" }, {}]);
  assert.deepEqual(sent, ["Control+Delete", "Delete", "button"]);
  const bare = await sessionOn(t, { windows: [shop] });
  await assert.rejects(bare.session.act("agent", { type: "press", key: "Control+Alt+Delete" }), CARD, "without the driver's check too");
});
