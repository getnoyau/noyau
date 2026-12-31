// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { X11Windows } from "./drivers/x11-windows.js";
import { ScreenSession } from "./session.js";

const shop = { id: 1, title: "Shop - Google Chrome", app: "google-chrome", x: 0, y: 0, width: 640, height: 800, isActive: true };
const terminal = { id: 2, title: "~", app: "ptyxis", x: 640, y: 0, width: 640, height: 800, isActive: false };

async function sessionOn(t, windows, extra = {}, options = {}) {
  const seen = [];
  const pointer = { x: 10, y: 10 };
  const session = await new ScreenSession({ sessionId: "noyau-agent-own", mode: "autonomous", ...options, driver: {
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

const drag = (toX, fromX = 300) => ({ type: "drag", from: { x: fromX, y: 300 }, to: { x: toX, y: 300 } });
const PRESSES = {
  click: click(300), "double click": { ...click(300), count: 2 }, "right click": { ...click(300), button: "right" }, "drag to the same point": drag(300), "drag of 1 px": drag(301), "long drag": drag(500),
  press: { type: "press", key: "Enter" }, type: { type: "type", text: "a" },
};
const approve = (session, kind) => session.answerConfirm(session.requestConfirm(kind, "what will happen").id, true);
// A clock that jumps: the 3 s in which the founder can stop a supervised action pass at once.
async function sessionIn(t, mode, windows, driver) {
  let nowMs = 1_000_000;
  const made = await sessionOn(t, windows, driver, { mode, now: () => (nowMs += 3500) });
  if (mode === "supervised") approve(made.session, "plan");
  return made;
}
const DRIVERS = {
  "X11 and older drivers": () => ({}),
  "a driver that names the window under a click": (window) => ({ windowAt: async () => ({ id: window.id, title: window.title, app: window.app }) }),
  "a driver that reads the panel": () => ({ settingsPanel: async () => "UserAccounts_Settings" }),
  "a driver that cannot read the panel, with both": (window) => ({ windowAt: async () => ({ id: window.id, title: window.title, app: window.app }), settingsPanel: async () => null }),
};

for (const mode of ["autonomous", "supervised"]) {
  for (const [page, kind] of [[{ app: "google-chrome", title: "Checkout - Payment - Google Chrome" }, "pay"], [{ app: "google-chrome", title: "Delete your account - Google Chrome" }, "delete"], [{ app: "SystemSettings", title: "Settings - Accounts" }, "system"]]) {
    test(`${mode}, "${page.title}": whatever presses waits for the card, and one approval lets one action through`, async (t) => {
      const window = { ...shop, ...page };
      await Promise.all(Object.entries(DRIVERS).map(async ([name, driver]) => {
        const { session, seen } = await sessionIn(t, mode, [window], driver(window));
        const refused = new RegExp(`confirmation first \\(${kind}\\)`);
        const runs = Object.entries(PRESSES).map(([label, action]) => [label, () => session.act("agent", action)]);
        for (const [label, run] of [...runs, ["fill-secret", () => session.fillSecretAt({ x: 300, y: 300 }, "vault-value")]]) {
          const what = `${label}, ${name}`;
          await assert.rejects(run(), refused, what);
          assert.deepEqual(seen, [], `${what}: reached the screen`);
          approve(session, kind);
          await run();
          assert.ok(seen.splice(0).length > 0, `${what}: with the approval`);
          await assert.rejects(run(), refused, `${what}: again`);
        }
        await assert.rejects(session.act("agent", { type: "something-new" }), refused, "an action nobody listed");
        for (const phase of ["down", "move", "up"]) await assert.rejects(session.act("agent", { type: "pointer", phase, x: 300, y: 300 }), { statusCode: 403 }, phase);
        approve(session, kind);
        await assert.rejects(session.act("agent", { type: "pointer", phase: "down", x: 300, y: 300 }), /Only the person/, "not even with an approval");
        assert.deepEqual(seen, []);
        for (const action of [{ type: "move", x: 300, y: 300 }, { type: "scroll", deltaY: 100 }, { type: "wait", ms: 1 }]) await session.act("agent", action);
        assert.ok(!seen.includes("button"), "a wheel turn presses nothing");
      }));
    });
  }

  test(`${mode}: a drag is judged at both ends, and takes every approval its windows need`, async (t) => {
    const payment = { ...terminal, app: "google-chrome", title: "Checkout - Google Chrome" };
    const settings = { ...shop, app: "SystemSettings", title: "Settings - Accounts" };
    const { session, seen } = await sessionIn(t, mode, [shop, payment]);
    for (const action of [drag(900), drag(300, 900)]) await assert.rejects(session.act("agent", action), /confirmation first \(pay\)/);
    await session.act("agent", drag(500));
    assert.deepEqual(seen.splice(0), ["button"], "an ordinary drag stays free");
    const both = await sessionIn(t, mode, [settings, payment]);
    approve(both.session, "system");
    await assert.rejects(both.session.act("agent", drag(900)), /confirmation first \(pay\)/);
    approve(both.session, "pay");
    await both.session.act("agent", drag(900));
    assert.deepEqual(both.seen, ["button"]);
    await assert.rejects(both.session.act("agent", drag(900)), /confirmation first/);
  });
}

for (const mode of ["autonomous", "supervised"]) {
  test(`${mode}: an approval counts only for what the window itself needs, whatever the agent declares`, async (t) => {
    const pages = [["pay", { app: "google-chrome", title: "Checkout - Google Chrome" }], ["delete", { app: "google-chrome", title: "Delete your account - Google Chrome" }], ["system", { app: "SystemSettings", title: "Settings - Accounts" }]];
    for (const [kind, page] of pages) {
      const { session, seen } = await sessionIn(t, mode, [{ ...shop, ...page }]);
      for (const declared of ["pay", "delete", "publish", "sign-in", "system"].filter((item) => item !== kind)) {
        approve(session, declared);
        for (const action of [click(300), drag(300), { type: "press", key: "Enter" }]) await assert.rejects(session.act("agent", { ...action, intent: declared }), new RegExp(`declared ${declared}.*confirmation first \\(${kind}\\)`), `${declared} on ${page.title}`);
        await assert.rejects(session.act("agent", click(300)), new RegExp(`confirmation first \\(${kind}\\)`), "nor without declaring it");
        approve(session, kind);
        await assert.rejects(session.act("agent", { ...click(300), intent: declared }), /declared/, "both approved: the declared one is still wrong");
        assert.deepEqual(seen, []);
        await session.act("agent", { ...click(300), intent: kind });
        assert.deepEqual(seen.splice(0), ["button"]);
      }
    }
    const { session, seen } = await sessionIn(t, mode, [shop]);
    await assert.rejects(session.act("agent", { ...click(300), intent: "publish" }), /confirmation first \(publish\)/, "a page that says nothing: the declared kind");
    approve(session, "publish");
    await session.act("agent", { ...click(300), intent: "publish" });
    assert.deepEqual(seen, ["button"]);
  });
}

test("supervised: nothing is pressed before the plan is approved, a vault value included", async (t) => {
  const { session, seen } = await sessionOn(t, [shop], {}, { mode: "supervised" });
  for (const run of [() => session.act("agent", drag(300)), () => session.fillSecretAt({ x: 300, y: 300 }, "vault-value")]) await assert.rejects(run(), { statusCode: 409 });
  assert.deepEqual(seen, []);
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

test("X11 lists the log out dialog that bypasses the window manager, says when it has the keyboard, and can focus it", async () => {
  // Children of the root from the bottom: 10 and 60 hold the managed 11 and 61, the others bypass the window manager (30 is not on
  // the screen, 70 closes while it is read).
  const programs = { 11: "XTerm", 61: "Shop", 20: "Xfce4-session", 30: "Xfce4-session", 40: "Xfwm4", 50: "lxqt-leave" };
  const world = { focus: 21, sent: [], isBroken: false };
  const parents = { 11: 10, 61: 60, 21: 20, 51: 50 };
  const windows = new X11Windows({ setup: { root: 1 }, sync: async () => {}, send: (code, _detail, body) => { world.sent.push([code, body.readUInt32LE(0)]); }, request: async (code, _detail, body) => {
    const id = body?.readUInt32LE(0);
    const children = id === 1 ? [10, 20, 30, 40, 50, 60, 70] : [];
    const reply = Buffer.alloc(32 + children.length * 4);
    if ((code === 43 && world.isBroken) || (code !== 15 && id === 70)) throw new Error("BadWindow");
    if (code === 43) reply.writeUInt32LE(world.focus, 8);
    if (code === 3) { reply[26] = id === 30 ? 0 : 2; reply[27] = [10, 11, 60, 61].includes(id) ? 0 : 1; }
    if (code === 15) { reply.writeUInt32LE(id === 1 ? 0 : parents[id] || 1, 12); reply.writeUInt16LE(children.length, 16); children.forEach((child, index) => reply.writeUInt32LE(child, 32 + index * 4)); }
    return reply;
  } });
  windows.property = async (id, name) => Buffer.from(name === "WM_CLASS" && programs[id] ? `x\0${programs[id]}\0` : "");
  windows.ids = async (_id, name) => ({ _NET_CLIENT_LIST_STACKING: [11, 61], _NET_ACTIVE_WINDOW: [11] })[name] || [];
  windows.atom = async () => 9;
  const seen = async () => (await windows.list()).map(({ id, app, isActive, takesKeyboard }) => `${id} ${app}${isActive ? " active" : ""}${takesKeyboard ? " keyboard" : ""}`);
  assert.deepEqual(await seen(), ["61 Shop", "50 lxqt-leave", "20 Xfce4-session keyboard", "11 XTerm active"], "in the order of the screen");
  for (const change of [{ isBroken: true }, { isBroken: false, focus: 11 }, { focus: 1 }]) {
    Object.assign(world, change);
    assert.deepEqual(await seen(), ["61 Shop", "50 lxqt-leave", "20 Xfce4-session", "11 XTerm active"], JSON.stringify(change));
  }
  assert.equal(await windows.focus(50), true);
  assert.deepEqual(world.sent, [[12, 50], [42, 50]], "raised, then given the keyboard, without the window manager");
  assert.equal(await windows.focus(40), false);
});

// Runs `change` once the action is announced to the founder.
const duringPause = (session, change) => { const timer = setInterval(() => { if (session.pendingStop) { clearInterval(timer); change(); } }, 20); timer.unref(); };

test("supervised: what happens during the 3 seconds before an action counts, and nothing is sent", { concurrency: 40 }, async (t) => {
  const back = { ...terminal, x: 0 };
  const changes = {
    "the person takes the screen": [({ session }) => session.setController("user", { takenBy: "input" }), /taken over/],
    "the person takes it and gives it back": [({ session }) => { session.setController("user", { takenBy: "input" }); session.setController("agent"); }, /taken over/],
    "the session is closed": [({ session }) => session.close(), /not being controlled/],
    "the founder presses Stop": [({ session }) => session.stopPending(), /stopped this action/],
    "the screen locks": [({ world }) => { world.isLocked = true; }, /locked/],
    "a payment page comes": [({ world }) => { world.windows = [{ ...shop, title: "Checkout - Google Chrome" }, back]; }, /confirmation first \(pay\)/],
    "a terminal comes to the front": [({ world }) => { world.windows = [{ ...back, isActive: true }, { ...shop, isActive: false }]; }, /off limits/],
    "a password manager opens": [({ world }) => { world.windows = [{ id: 7, title: "Unlock", app: "keepassxc", x: 0, y: 0, width: 900, height: 700, isActive: true }, { ...shop, isActive: false }]; }, /off limits/],
  };
  const actions = {
    click: (session) => session.act("agent", click(300)), press: (session) => session.act("agent", { type: "press", key: "Enter" }), drag: (session) => session.act("agent", drag(500)),
    "fill-secret": (session) => session.fillSecretAt({ x: 300, y: 300 }, "vault-value"),
    batch: (session) => session.batch("select France", async () => { await session.act("agent", click(300)); await session.act("agent", { type: "press", key: "Enter" }); }),
  };
  await Promise.all(Object.entries(changes).flatMap(([name, [change, refusal]]) => Object.entries(actions).map(([label, run]) => t.test(`${label}: ${name}`, async (t) => {
    const world = { isLocked: false, windows: [shop, back] };
    const made = await sessionOn(t, [], { isLocked: async () => world.isLocked, windows: async () => world.windows }, { mode: "supervised" });
    approve(made.session, "plan");
    duringPause(made.session, () => change({ ...made, world }));
    await assert.rejects(run(made.session), refusal);
    assert.deepEqual(made.seen, []);
    if (name === "the person takes the screen") assert.equal(made.session.controller, "user");
  }))));
});

test("supervised: one approval lets one announced action through, and Stop does not use it up", async (t) => {
  const { session, seen } = await sessionOn(t, [{ ...shop, title: "Checkout - Google Chrome" }], {}, { mode: "supervised" });
  approve(session, "plan");
  approve(session, "pay");
  duringPause(session, () => session.stopPending());
  await assert.rejects(session.act("agent", click(300)), /stopped this action/);
  assert.deepEqual([seen, session.confirmations.isApproved("pay")], [[], true]);
  approve(session, "plan");
  await session.act("agent", click(300));
  assert.deepEqual(seen, ["button"]);
  await assert.rejects(session.act("agent", click(300)), /confirmation first \(pay\)/);
});

test("a change of hands just before the press, or between two steps of a batch, stops the action", async (t) => {
  for (const mode of ["autonomous", "supervised"]) {
    let onSize = () => {};
    const { session, seen } = await sessionIn(t, mode, [shop], { size: async () => { onSize(); return { widthPx: 1280, heightPx: 800 }; } });
    const swap = () => { session.setController("user", { takenBy: "input" }); session.setController("agent"); session.graceUntilMs = 0; };
    let calls = 0;
    onSize = () => { calls += 1; };
    await session.act("agent", { type: "press", key: "Enter" });
    const last = calls;
    calls = 0;
    onSize = () => { calls += 1; if (calls === last) swap(); };
    await assert.rejects(session.act("agent", { type: "press", key: "Enter" }), /taken over/, mode);
    onSize = () => {};
    assert.deepEqual(seen, ["press"], mode);
    await session.act("agent", { type: "windows" });
    await assert.rejects(session.batch("two steps", async () => { await session.act("agent", { type: "press", key: "Tab" }); swap(); await session.act("agent", { type: "press", key: "Enter" }); }), /taken over/, mode);
    assert.deepEqual(seen, ["press", "press"], mode);
  }
});

test("supervised: an action sent while a batch runs has its own announcement, and Stop works on it", async (t) => {
  const { session, seen } = await sessionOn(t, [shop], {}, { mode: "supervised" });
  approve(session, "plan");
  const labels = [];
  session.subscribe((type, state) => { if (type === "state" && state.pendingStop && labels.at(-1) !== state.pendingStop.label) labels.push(state.pendingStop.label); });
  let outside;
  let start;
  const started = new Promise((resolve) => { start = resolve; });
  const sent = started.then(() => { outside = session.act("agent", click(300)); outside.catch(() => {}); });
  await session.batch("two keys", async () => {
    await session.act("agent", { type: "press", key: "Tab" });
    start();
    await sent;
    duringPause(session, () => session.stopPending());
    await session.act("agent", { type: "press", key: "Enter" }).catch(() => {});
  });
  await assert.rejects(outside, /stopped this action/);
  assert.deepEqual(seen, ["press", "press"], "the batch went on; the click was stopped");
  assert.deepEqual(labels, ["two keys", "click"]);
});

test("supervised: two announcements at once are shown one after the other, and stopping the first withdraws the plan", async (t) => {
  const { session, seen } = await sessionOn(t, [shop], {}, { mode: "supervised" });
  approve(session, "plan");
  const press = (key) => () => session.act("agent", { type: "press", key });
  const [first, second] = [session.batch("first", press("Tab")), session.batch("second", press("Enter"))];
  duringPause(session, () => session.stopPending());
  await Promise.all([assert.rejects(first, /stopped this action/), assert.rejects(second, { statusCode: 409 })]);
  assert.deepEqual(seen, []);
  approve(session, "plan");
  await Promise.all([session.batch("first", press("Tab")), session.batch("second", press("Enter"))]);
  assert.deepEqual(seen, ["press", "press"]);
});

test("the live view forgets the desktop once the screen locks, says so, and shows it again after", async (t) => {
  const world = { isLocked: false, isSilent: false };
  const { session } = await sessionOn(t, [shop], {
    isLocked: async () => { if (world.isSilent) throw new Error("no answer"); return world.isLocked; },
    capture: async () => { if (world.isLocked) throw new Error("The screen is locked."); return { widthPx: 8, heightPx: 8, data: Buffer.alloc(256, 200) }; },
  });
  const watch = () => { const seen = []; const leave = session.subscribe((type, data) => { if (type === "frame") seen.push("picture"); else if (type === "state") seen.push(data.isScreenLocked ? "locked" : "open"); }); return { seen, leave }; };
  const until = async (check) => { for (let n = 0; n < 200 && !check(); n += 1) await new Promise((resolve) => { setTimeout(resolve, 20); }); assert.ok(check()); };
  const first = watch();
  await until(() => first.seen.includes("picture"));
  world.isLocked = true;
  await until(() => first.seen.at(-1) === "locked");
  const second = watch();
  assert.deepEqual(second.seen, ["locked"], "a viewer who joins now gets no picture from before the lock");
  world.isLocked = false;
  await until(() => second.seen.includes("picture"));
  assert.deepEqual(second.seen, ["locked", "open", "picture"]);
  Object.assign(world, { isLocked: true, isSilent: true });
  await until(() => !session.lastFrame);
  assert.deepEqual(watch().seen, ["open"], "without an answer about the lock, no old picture either");
});

test("a page that changes between the check and the keyboard gets nothing", async (t) => {
  const page = { url: "https://shop.example/login" };
  const { session, seen } = await sessionOn(t, [shop], { readPage: async () => { if (page.url === null) throw new Error("no answer"); return page; } });
  const fill = () => session.fillSecretAt({ x: 300, y: 300 }, "vault-value", { note: "SHOP · shop.example", assertPlace: (url) => { if (url !== "https://shop.example/login") throw new Error(`refused on ${url || "nothing"}`); } });
  page.url = "https://evil.test/";
  await assert.rejects(fill(), /refused on https:\/\/evil/);
  page.url = null;
  await assert.rejects(fill(), /refused on nothing/);
  assert.ok(!seen.includes("type"));
  page.url = "https://shop.example/login";
  await fill();
  assert.ok(seen.includes("type"));
  assert.equal(session.steps.at(-1).note, "SHOP · shop.example");
});

test("a password held to password fields is typed only once such a field has the focus", async (t) => {
  let isPassword = false;
  const { session, seen } = await sessionOn(t, [shop], { isPasswordFocused: async () => { if (isPassword === null) throw new Error("no answer"); return isPassword; } });
  const fill = () => session.fillSecretAt({ x: 300, y: 300 }, "vault-value", { isPasswordOnly: true });
  await assert.rejects(fill(), /not a password field/);
  isPassword = null;
  await assert.rejects(fill(), /did not say what is on the screen/);
  assert.ok(!seen.includes("type"), String(seen));
  isPassword = true;
  await fill();
  assert.ok(seen.includes("type"), String(seen));
});
