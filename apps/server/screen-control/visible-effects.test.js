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

for (const [name, action] of Object.entries(ACTIONS)) {
  test(`${name}: "none" only when nothing at all changed, and it is never done a second time`, async (t) => {
    const { driver, act } = await open(t);
    assert.equal((await act(action)).effect, undefined);
    driver.reacts = false;
    driver.calls.length = 0;
    const still = await act(action);
    assert.equal(still.effect, "none");
    assert.match(still.hint, /Nothing (visible changed|moved)/);
    assert.equal(driver.calls.filter((call) => ["button", "press"].includes(call)).length, { click: 1, drag: 1, press: 1, scroll: 0 }[name]);
  });
}

test("a slow effect is waited for, and a screen that cannot be compared claims nothing", async (t) => {
  const { driver, act } = await open(t);
  driver.reacts = false;
  setTimeout(() => { driver.shade = 200; }, 500);
  assert.equal((await act(ACTIONS.press)).effect, undefined);
  driver.capture = async () => { throw new Error("no picture"); };
  assert.equal((await act(ACTIONS.press)).effect, undefined);
  delete driver.capture;
  assert.equal((await act(ACTIONS.click)).effect, undefined);
});

test("no picture is taken between the last check of the front window and the key", async (t) => {
  const { driver, act } = await open(t);
  driver.calls.length = 0;
  await act(ACTIONS.press);
  const press = driver.calls.indexOf("press");
  assert.ok(press > 0);
  assert.equal(driver.calls.slice(0, press).at(-1), "windows");
});

const ASK = "Type the code sent to your phone";
const LOOK = /have not looked at the result/;

test("an ask waits until the agent has looked at what it did; any look counts, a failed one too", async (t) => {
  const looks = {
    screenshot: (session) => session.screenshot(), windows: (session) => session.act("agent", { type: "windows" }), read: (session) => session.act("agent", { type: "read" }),
    "failed read": (session, driver) => { driver.readPage = async () => { throw new Error("no answer"); }; return session.act("agent", { type: "read" }).catch(() => {}); },
    "failed screenshot": (session, driver) => { driver.capture = async () => { throw new Error("no picture"); }; return session.screenshot().catch(() => {}); },
  };
  for (const [name, look] of Object.entries(looks)) {
    const { driver, session, act } = await open(t);
    await session.assertAskable(ASK);
    await act(ACTIONS.click);
    await assert.rejects(session.assertAskable(ASK), LOOK, name);
    await look(session, driver);
    await session.assertAskable(ASK);
  }
});

test("a refusal that sends the agent to ask is not followed by a refusal to ask", async (t) => {
  const { driver, session, act } = await open(t);
  await act(ACTIONS.click);
  driver.isPasswordFocused = async () => true;
  await assert.rejects(act({ type: "type", text: "secret" }), /This is a password field: nothing was typed/);
  await session.assertAskable("Type your password in the field");
});

test("a locked screen, a shutdown dialog and what cannot be read are asked about at once; the captcha card always", async (t) => {
  const states = {
    locked: { isLocked: async () => true },
    "shutdown dialog": { powerChoice: async () => true },
    unreadable: { windows: async () => { throw new Error("no answer"); } },
  };
  for (const [name, state] of Object.entries(states)) {
    const { driver, session, act } = await open(t);
    await act(ACTIONS.click);
    Object.assign(driver, state);
    await assert.doesNotReject(session.assertAskable(ASK), name);
  }
  const { session, act } = await open(t);
  await act(ACTIONS.click);
  assert.ok(session.requestCaptcha("Captcha", "captcha").id);
});

test("once the person has had the screen, the agent's earlier action no longer counts", async (t) => {
  const { session, act } = await open(t);
  await act(ACTIONS.click);
  session.setController("user");
  session.setController("agent");
  await session.assertAskable(ASK);
});

const ASKS = {
  English: ["Unlock the screen", "Help me"], French: ["D\u00e9verrouille ton \u00e9cran", "Aide-moi"], Korean: ["\ud654\uba74 \uc7a0\uae08\uc744 \ud574\uc81c\ud574 \uc8fc\uc138\uc694", "\ub3c4\uc640\uc8fc\uc138\uc694"],
  Chinese: ["\u8bf7\u8f93\u5165\u624b\u673a\u9a8c\u8bc1\u7801", "\u5e2e\u5e2e\u6211"], Japanese: ["\u753b\u9762\u306e\u30ed\u30c3\u30af\u3092\u89e3\u9664\u3057\u3066\u304f\u3060\u3055\u3044", "\u52a9\u3051\u3066"], Thai: ["\u0e01\u0e23\u0e38\u0e13\u0e32\u0e1b\u0e25\u0e14\u0e25\u0e47\u0e2d\u0e01\u0e2b\u0e19\u0e49\u0e32\u0e08\u0e2d", "\u0e0a\u0e48\u0e27\u0e22"],
};
for (const [language, [clear, vague]] of Object.entries(ASKS)) {
  test(`an ask says what to do: ${language}`, async (t) => {
    const { session } = await open(t);
    await session.assertAskable(clear);
    for (const text of [vague, "", "?? ... !!"]) await assert.rejects(session.assertAskable(text), /Say exactly what the person has to do/, text);
  });
}
