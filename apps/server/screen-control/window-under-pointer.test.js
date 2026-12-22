// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { X11Windows } from "./drivers/x11-windows.js";
import { ScreenSession } from "./session.js";

const shop = { id: 1, title: "Shop - Google Chrome", app: "google-chrome", x: 0, y: 0, width: 640, height: 800, isActive: true };
const terminal = { id: 2, title: "~", app: "ptyxis", x: 640, y: 0, width: 640, height: 800, isActive: false };

async function sessionOn(t, windows, extra = {}) {
  const seen = [];
  const pointer = { x: 10, y: 10 };
  const session = await new ScreenSession({ sessionId: "noyau-agent-own", mode: "autonomous", driver: {
    open: async () => {}, close: () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, isPasswordFocused: async () => false,
    pointer: async () => pointer, move: async () => {}, button: async (_name, isDown) => { if (isDown) seen.push("button"); }, wheel: async () => { seen.push("wheel"); },
    press: async () => { seen.push("press"); }, type: async () => { seen.push("type"); }, releaseAll: async () => {}, windows: async () => windows, focusWindow: async () => true, ...extra,
  } }).start();
  t.after(() => session.close());
  return { session, seen, pointer };
}
const click = (x, y = 400) => ({ type: "click", x, y });

test("a click beside the front window is judged by the window it lands on", async (t) => {
  const { session, seen, pointer } = await sessionOn(t, [shop, terminal]);
  await session.act("agent", click(100));
  assert.deepEqual(seen, ["button"]);
  for (const action of [click(900), { type: "drag", from: { x: 100, y: 100 }, to: { x: 900, y: 100 } }, { type: "drag", from: { x: 900, y: 100 }, to: { x: 100, y: 100 } }, { type: "scroll", deltaY: 200, x: 900, y: 100 }]) {
    await assert.rejects(session.act("agent", action), { statusCode: 403 }, JSON.stringify(action));
  }
  await assert.rejects(session.fillSecretAt({ x: 900, y: 100 }, "vault-value"), { statusCode: 403 });
  pointer.x = 900;
  await assert.rejects(session.act("agent", { type: "scroll", deltaY: 200 }), { statusCode: 403 }, "a wheel turn goes where the pointer is");
  assert.deepEqual(seen, ["button"], "nothing else reached the screen");
  await session.act("agent", { type: "press", key: "Enter" });
  assert.deepEqual(seen, ["button", "press"], "keys go to the front window only");
});

test("a window kept above the front one takes the click; one behind it or reduced does not", async (t) => {
  const over = { ...terminal, x: 0 };
  const above = await sessionOn(t, [over, shop]);
  await assert.rejects(above.session.act("agent", click(100)), { statusCode: 403 });
  for (const windows of [[shop, over], [{ ...over, isMinimized: true }, shop]]) {
    const { session, seen } = await sessionOn(t, windows);
    await session.act("agent", click(100));
    assert.deepEqual(seen, ["button"]);
  }
});

test("a payment page or a sensitive setting beside the front window asks for the card", async (t) => {
  for (const [other, kind] of [[{ app: "firefox", title: "Checkout" }, "pay"], [{ app: "SystemSettings", title: "Settings" }, "system"]]) {
    const { session, seen } = await sessionOn(t, [shop, { ...terminal, ...other }]);
    await assert.rejects(session.act("agent", click(900)), new RegExp(`confirmation first \\(${kind}\\)`));
    await session.act("agent", click(100));
    assert.deepEqual(seen, ["button"]);
  }
});

test("a click that passes through an overlay is judged by the window the system gives it to", async (t) => {
  const overlay = { id: 3, title: "", app: "overlay", x: 0, y: 0, width: 1280, height: 800, isActive: false };
  const asked = [];
  const on = (windowAt) => sessionOn(t, [overlay, shop, terminal], { windowAt: async (point) => { asked.push(point); return windowAt(point); } });
  const real = await on(({ x }) => ({ id: x < 640 ? 1 : 2, title: "", app: "" }));
  await real.session.act("agent", click(100));
  await assert.rejects(real.session.act("agent", click(900)), { statusCode: 403 }, "the listed window tells its program");
  await assert.rejects(real.session.fillSecretAt({ x: 900, y: 100 }, "vault-value"), { statusCode: 403 });
  assert.deepEqual(real.seen, ["button"]);
  assert.deepEqual(asked[0], { x: 100, y: 400 });
  const unlisted = await on(() => ({ id: 9, title: "Vault", app: "keepassxc" }));
  await assert.rejects(unlisted.session.act("agent", click(100)), { statusCode: 403 }, "a window the list lacks");
  const nothing = await on(() => null);
  await nothing.session.act("agent", click(100));
  assert.deepEqual(nothing.seen, ["button"]);
  const broken = await on(() => { throw new Error("no answer"); });
  await assert.rejects(broken.session.act("agent", click(100)), { statusCode: 503 });
  assert.deepEqual([...unlisted.seen, ...broken.seen], []);
});

test("with no window in front, the agent can still list the windows and focus one", async (t) => {
  const { session } = await sessionOn(t, [{ ...shop, isActive: false }]);
  assert.ok(JSON.stringify(await session.act("agent", { type: "windows" })).includes("Shop"));
  await session.act("agent", { type: "focus", id: 1 });
});

test("X11 always tells the active window, listed or not, and fails when it cannot be read", async () => {
  const listed = async ({ stack, active, broken = [] }) => {
    const windows = new X11Windows({ setup: { root: 1 } });
    windows.stack = async () => stack;
    windows.ids = async (_id, name) => (name === "_NET_ACTIVE_WINDOW" && active ? [active] : []);
    windows.describe = async (id, activeId) => { if (broken.includes(id)) throw new Error("BadWindow"); return { id, title: id === 9 ? "" : `w${id}`, app: "", isActive: id === activeId }; };
    return (await windows.list()).map(({ id, isActive }) => (isActive ? `${id}*` : `${id}`));
  };
  assert.deepEqual(await listed({ stack: [3, 2], active: 2 }), ["3", "2*"]);
  assert.deepEqual(await listed({ stack: [3, 2], active: 9 }), ["3", "2", "9*"], "one that is not listed and has no title");
  assert.deepEqual(await listed({ stack: [3, 2], active: 2, broken: [3] }), ["2*"], "another window may close meanwhile");
  await assert.rejects(listed({ stack: [3, 2], active: 2, broken: [2] }), /active window closed/);
  assert.deepEqual(await listed({ stack: [3], active: 0 }), ["3"], "no window manager, no active window");
});

test("X11 orders the windows as the X server does, even when the window manager publishes its list upside down", async () => {
  // Root 1 holds the frames 30, 10 and 20 from the bottom to the top; 10 and 20 hold the windows 11 and 21, 12 has gone.
  const nodes = { 1: [0, [30, 10, 20]], 30: [1, []], 10: [1, [11]], 20: [1, [21]], 11: [10, []], 21: [20, []] };
  const windows = new X11Windows({ setup: { root: 1 }, request: async (_code, _detail, body) => {
    const node = nodes[body.readUInt32LE(0)];
    if (!node) throw new Error("BadWindow");
    const reply = Buffer.alloc(32 + node[1].length * 4);
    reply.writeUInt32LE(node[0], 12);
    reply.writeUInt16LE(node[1].length, 16);
    node[1].forEach((id, index) => reply.writeUInt32LE(id, 32 + index * 4));
    return reply;
  } });
  for (const published of [[12, 11, 21], [21, 11, 12]]) {
    windows.ids = async () => [...published];
    assert.deepEqual(await windows.stack(), [21, 11, 12]);
  }
});
