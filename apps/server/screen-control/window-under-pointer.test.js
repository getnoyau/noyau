// SPDX-License-Identifier: AGPL-3.0-only
import test, { describe } from "node:test";
import assert from "node:assert/strict";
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

test("a payment page or a sensitive setting beside the front window asks for the card", async (t) => {
  for (const [other, kind] of [[{ app: "firefox", title: "Checkout" }, "pay"], [{ app: "SystemSettings", title: "Settings" }, "system"]]) {
    const { session, seen } = await sessionOn(t, [shop, { ...terminal, ...other }]);
    await assert.rejects(session.act("agent", click(900)), new RegExp(`confirmation first \\(${kind}\\)`));
    await session.act("agent", click(100));
    assert.deepEqual(seen, ["button"]);
  }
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

// Real pauses between clicks, and sessions of their own: side by side.
describe("windows that need a card", { concurrency: true }, () => {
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
