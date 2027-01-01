// SPDX-License-Identifier: AGPL-3.0-only
// The wiring: what an agent opens through its screen is closed when it is done, and nothing of the person's.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ScreenControl } from "./manager.js";
import { FORGOTTEN_AFTER_MS } from "./agent-windows.js";

const A = "noyau-agent-a";
const MINE = "https://person.example/inbox";
const page = (url, extra = {}) => ({ url, title: `Title of ${url}`, fields: [], ...extra });

// A Mac with one Firefox window holding the person's tab; apps open as windows of their own.
function computer() {
  const state = { tabs: [page(MINE)], active: 0, front: 1, apps: [], pressed: [], idleMs: 10 * 60_000, isClosed: false, fail: null };
  const shownTabs = () => (state.front === 2 ? [state.other] : state.tabs);
  const second = () => ({ id: 2, app: "Firefox", appId: "org.mozilla.firefox", title: state.other.title, isActive: state.front === 2, x: 0, y: 0, width: 1000, height: 800 });
  const browser = () => ({ id: 1, app: "Firefox", appId: "org.mozilla.firefox", title: state.tabs[state.active]?.title || "", isActive: state.front === 1, x: 0, y: 0, width: 1000, height: 800 });
  const driver = {
    id: "macos", hearsPerson: true, open: async (listener) => { state.input = listener; }, close: () => {}, keepAwake: () => {}, releaseAll: async () => {},
    size: async () => ({ widthPx: 1000, heightPx: 800 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }), isPasswordFocused: async () => false,
    move: async () => {}, button: async () => {}, type: async (text) => { state.typed = text; },
    press: async (key) => {
      state.pressed.push(key);
      if (key === state.takenAt) state.input("key");
      if (key === "Meta+w" && !state.tabs[state.active].isSticky) {
        state.tabs.splice(state.active, 1);
        state.active = Math.max(0, state.active - 1);
      }
      if (key === "Enter" && state.typed?.startsWith("http")) state.tabs[state.active] = page(state.typed);
    },
    windows: async () => [...state.apps.map((app) => ({ ...app, isActive: state.front === app.id })), browser(), ...(state.other ? [second()] : [])],
    focusWindow: async (id) => { state.front = id; return true; },
    closeWindow: async (id) => { state.apps = state.apps.filter((app) => app.id !== id); state.front = 1; return true; },
    chromeWindows: async () => [...(state.tabs.length ? [{ ...state.tabs[state.active], active: state.front === 1 }] : []), ...(state.other ? [{ ...state.other, active: state.front === 2 }] : [])],
    readDocument: async () => ({ ...(state.front === 2 ? state.other : state.tabs[state.active]), hasGap: false }),
    personIdleMs: async () => state.idleMs,
    readPage: async () => ({ controls: shownTabs().map((tab) => ({ tag: "input", type: "radio", label: tab.title })) }),
    findApps: async () => [{ bundleId: "com.apple.calculator", name: "Calculator" }],
    openApp: async () => { state.apps.push({ id: 7, app: "Calculator", appId: "com.apple.calculator", title: "Calculator", x: 0, y: 0, width: 200, height: 300 }); state.front = 7; },
    isAppRunning: async () => state.wasRunning === true,
  };
  return { state, driver };
}

async function setup(t, { dataDir, isAgentGone, clock = { ms: 0 }, made = computer() } = {}) {
  const folder = dataDir || await fs.mkdtemp(path.join(os.tmpdir(), "tidy-"));
  const { state, driver } = made;
  const manager = new ScreenControl({
    dataDir: folder, presenceCheckMs: 0, now: () => Date.now() + clock.ms, isEnabled: () => true, getMode: () => "autonomous", isAgentGone,
    tidyPacing: { lookMs: 1, settleMs: 1 }, pick: () => ({ reason: null, driver }),
    openPage: async (_id, url) => { state.tabs.push(page(url)); state.active = state.tabs.length - 1; state.front = 1; return new URL(url).origin; },
  });
  t.after(async () => {
    await manager.closeAll();
    clearInterval(manager.sweeper);
    if (!dataDir) await fs.rm(folder, { recursive: true, force: true });
  });
  const act = async (action) => (await manager.acquire(A)).act("agent", action);
  const open = (url) => act({ type: "open", url });
  const urls = () => state.tabs.map((tab) => tab.url);
  return { manager, state, act, open, urls, folder, clock, made };
}

const THREE = ["https://a.example/1", "https://b.example/2", "https://c.example/3"];

test("done closes the three pages the agent opened and leaves the person's tab", async (t) => {
  const { manager, open, urls } = await setup(t);
  for (const url of THREE) await open(url);
  assert.deepEqual(await manager.release(A), { closed: true });
  assert.deepEqual(urls(), [MINE]);
});

test("a page with a filled field stays, and done says so in one sentence", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  await open(THREE[0]);
  state.tabs[1].fields = [{ label: "Reply", isFilled: true }];
  const done = await manager.release(A);
  assert.match(done.note, /^One page or window you opened stays open/);
  assert.deepEqual(urls(), [MINE, THREE[0]]);
});

test("a page the agent typed in stays, and --keep keeps everything", async (t) => {
  const first = await setup(t);
  await first.open(THREE[0]);
  await first.act({ type: "type", text: "hello" });
  await first.manager.release(A);
  assert.equal(first.urls().length, 2);

  const second = await setup(t);
  await second.open(THREE[0]);
  assert.deepEqual(await second.manager.release(A, { isKeeping: true }), { closed: true });
  assert.equal(second.urls().length, 2);
  assert.equal(second.state.pressed.includes("Meta+w"), false);
});

test("the person's tab in front is never closed", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  await open(THREE[0]);
  state.active = 0;
  const done = await manager.release(A);
  assert.deepEqual(urls(), [MINE, THREE[0]]);
  assert.ok(done.note);
  assert.equal(state.pressed.includes("Meta+w"), false);
});

test("a second address on the same site goes into the agent's tab", async (t) => {
  const { open, urls } = await setup(t);
  await open("https://a.example/1");
  await open("https://a.example/2");
  assert.deepEqual(urls(), [MINE, "https://a.example/2"]);
});

test("a page that asks to stay is answered Escape and kept", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  await open(THREE[0]);
  state.tabs[1].isSticky = true;
  const done = await manager.release(A);
  assert.deepEqual(state.pressed.slice(-2), ["Meta+w", "Escape"]);
  assert.equal(urls().length, 2);
  assert.ok(done.note);
});

test("the page where the person is asked to act waits, and closes after the answer", async (t) => {
  const { manager, open, urls } = await setup(t);
  await open(THREE[0]);
  const session = await manager.acquire(A);
  session.requestUser("Type the code sent to your phone");
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  assert.deepEqual(await manager.release(A), { closed: false });
  assert.equal((await manager.ledger.of(A))[0].isAsked, true);
  session.setController("agent");
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  await manager.release(A);
  assert.deepEqual(urls(), [MINE]);
});

test("an app window the agent opened is closed, and the app quit only if it was not running", async (t) => {
  for (const wasRunning of [false, true]) {
    const { manager, state, act } = await setup(t);
    state.wasRunning = wasRunning;
    await act({ type: "open-app", name: "Calculator" });
    await manager.release(A);
    assert.deepEqual(state.apps, []);
  }
});

test("after a restart nothing is closed until the agent is gone and the person is away", async (t) => {
  const made = computer();
  const first = await setup(t, { made });
  await first.open(THREE[0]);
  await first.manager.closeAll();

  let isGone = false;
  const again = await setup(t, { made, dataDir: first.folder, isAgentGone: () => isGone });
  await again.manager.tidyForgotten();
  assert.equal(again.urls().length, 2);

  isGone = true;
  made.state.idleMs = 5_000;
  await again.manager.tidyForgotten();
  assert.equal(again.urls().length, 2);

  made.state.idleMs = 2 * FORGOTTEN_AFTER_MS;
  again.clock.ms += FORGOTTEN_AFTER_MS;
  await again.manager.tidyForgotten();
  assert.deepEqual(again.urls(), [MINE]);
});

const journal = async (manager) => {
  await manager.logOf("tidy").queue;
  return (await fs.readFile(path.join(manager.root, "tidy.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
};

test("a person who takes the screen while the agent goes back to its tab stops the opening", async (t) => {
  const { state, open, urls } = await setup(t);
  await open("https://a.example/1");
  // Past the grace given to the person's hand.
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  state.takenAt = "Meta+l";
  state.typed = "";
  await assert.rejects(open("https://a.example/2"), /taken over/);
  assert.deepEqual(urls(), [MINE, "https://a.example/1"]);
  assert.equal(state.typed, "");
  assert.equal(state.pressed.includes("Enter"), false);
});

test("a page that was already in front, or whose title another tab has, is never closed", async (t) => {
  const first = await setup(t);
  await first.open(MINE);
  const done = await first.manager.release(A);
  assert.deepEqual(first.urls(), [MINE, MINE]);
  assert.ok(done.note);

  const second = await setup(t);
  second.state.tabs.unshift({ url: "https://person.example/other", title: `Title of ${THREE[0]}`, fields: [] });
  second.state.active = 1;
  await second.open(THREE[0]);
  await second.manager.release(A);
  assert.equal(second.urls().length, 3);
  assert.equal(second.state.pressed.includes("Meta+w"), false);
});

test("the journal says what was closed and why the rest stayed, with the site only", async (t) => {
  const { manager, state, open } = await setup(t);
  await open("https://a.example/secret?token=abc");
  await open(THREE[1]);
  state.tabs[1].fields = [{ label: "Reply", isFilled: true }];
  await manager.release(A);
  const lines = await journal(manager);
  assert.deepEqual(lines.map(({ action, targetId, details }) => [action, targetId, details.site, details.reason, details.by, details.browser]), [
    ["closed", A, "https://b.example", undefined, "done", "org.mozilla.firefox"],
    ["kept", A, "https://a.example", "filled", "done", "org.mozilla.firefox"],
  ]);
  assert.doesNotMatch(JSON.stringify(lines), /secret|token|Title of/);
});

// The same page each time in a new tab: the person's tab is in front between two openings.
const openThrice = async (state, open) => {
  for (let turn = 0; turn < 3; turn += 1) {
    state.active = 0;
    await open(THREE[0]);
  }
};

test("the agent's own tabs are not its twins: three of the same page, three closed", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  await openThrice(state, open);
  assert.equal(urls().length, 4);
  await manager.release(A);
  assert.deepEqual(urls(), [MINE]);
});

test("a page the person already had open once: none is closed", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  state.tabs.push({ url: THREE[0], title: `Title of ${THREE[0]}`, fields: [] });
  await openThrice(state, open);
  const done = await manager.release(A);
  assert.equal(urls().length, 5);
  assert.equal(state.pressed.includes("Meta+w"), false);
  assert.ok(done.note);
});

const later = () => new Promise((resolve) => { setTimeout(resolve, 30); });
const sameAsFirst = () => ({ url: THREE[0], title: `Title of ${THREE[0]}`, fields: [] });

test("a single page closes even after the person used the computer, and on one that cannot tell", async (t) => {
  for (const isTelling of [true, false]) {
    const made = computer();
    if (!isTelling) delete made.driver.personIdleMs;
    const { manager, state, open, urls } = await setup(t, { made });
    await open(THREE[0]);
    await later();
    state.idleMs = 10;
    await manager.release(A);
    assert.deepEqual(urls(), [MINE]);
  }
});

test("a single page stays when another tab of its title is there at the close, in any window", async (t) => {
  for (const isOtherWindow of [false, true]) {
    const { manager, state, open } = await setup(t);
    await open(THREE[0]);
    if (isOtherWindow) state.other = sameAsFirst();
    else state.tabs.splice(1, 0, sameAsFirst());
    state.active = state.tabs.length - 1;
    const done = await manager.release(A);
    assert.equal(state.pressed.includes("Meta+w"), false);
    assert.ok(done.note);
  }
});

test("copies of a page all stay once the person used the computer", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  await openThrice(state, open);
  await later();
  state.idleMs = 10;
  await manager.release(A);
  assert.equal(urls().length, 4);
  assert.equal((await journal(manager)).filter((line) => line.details.reason === "touched").length, 1);
});

test("a tab of the agent closed by hand, then opened again, never costs the person theirs", async (t) => {
  const { manager, state, open } = await setup(t);
  await open(THREE[0]);
  await later();
  state.tabs[1] = { ...sameAsFirst(), isPersons: true };
  state.idleMs = 10;
  state.active = 0;
  await open(THREE[0]);
  await manager.release(A);
  assert.equal(state.tabs.length, 3);
  assert.equal(state.pressed.includes("Meta+w"), false);
});

test("the sweep still asks that nobody touched the computer since the page opened", async (t) => {
  const { manager, state, open, urls, clock } = await setup(t, { isAgentGone: () => true });
  await open(THREE[0]);
  await manager.close(A);
  clock.ms += FORGOTTEN_AFTER_MS;
  state.idleMs = 5 * 60_000;
  await manager.tidyForgotten();
  assert.equal(urls().length, 2);
});
