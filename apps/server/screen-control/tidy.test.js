// SPDX-License-Identifier: AGPL-3.0-only
// The wiring: what an agent opens through its screen is closed when it is done, and nothing of the person's.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ScreenControl } from "./manager.js";

const A = "noyau-agent-a";
const MINE = "https://person.example/inbox";
const page = (url, extra = {}) => ({ url, title: `Title of ${url}`, fields: [], ...extra });

// A Mac with one Firefox window holding the person's tab; apps open as windows of their own.
function computer() {
  const state = { tabs: [page(MINE)], active: 0, front: 1, apps: [], pressed: [], clicked: [], point: null, suffix: "", idleMs: 10 * 60_000, isClosed: false, fail: null };
  // A window is titled after its tab, plus what the browser adds (nothing for Firefox on a Mac).
  const titled = (tab) => ({ ...tab, title: `${tab.title}${state.suffix}` });
  const shownTabs = () => (state.front === 2 ? [state.other] : state.tabs);
  const second = () => ({ id: 2, app: "Firefox", appId: "org.mozilla.firefox", title: state.other.title, isActive: state.front === 2, x: 0, y: 0, width: 1000, height: 800 });
  const browser = () => ({ id: 1, app: "Firefox", appId: "org.mozilla.firefox", title: state.tabs[state.active] ? titled(state.tabs[state.active]).title : "", isActive: state.front === 1, x: 0, y: 0, width: 1000, height: 800 });
  const driver = {
    id: "macos", hearsPerson: true, open: async (listener) => { state.input = listener; }, close: () => {}, keepAwake: () => {}, releaseAll: async () => {},
    size: async () => ({ widthPx: 1000, heightPx: 800 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }), isPasswordFocused: async () => false,
    move: async (point) => {
      state.point = point;
      if (state.takenAt === "move") state.input("mouse");
    },
    button: async (_name, isDown) => {
      const index = Math.round((state.point.x - 20) / 50);
      if (isDown && state.point.y === 35 && state.tabs[index]) { state.active = index; state.clicked.push(state.tabs[index].url); }
    }, type: async (text) => { state.typed = text; },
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
    chromeWindows: async () => [...(state.tabs.length ? [{ ...titled(state.tabs[state.active]), active: state.front === 1 }] : []), ...(state.other ? [{ ...state.other, active: state.front === 2 }] : [])],
    readDocument: async () => ({ ...(state.front === 2 ? state.other : titled(state.tabs[state.active])), hasGap: false }),
    personIdleMs: async () => state.idleMs,
    readPage: async () => ({ controls: shownTabs().map((tab, index) => ({ tag: "input", type: "radio", label: tab.title, checked: state.front === 2 || index === state.active, x: 20 + index * 50, y: 35 })) }),
    findApps: async () => [{ bundleId: "com.apple.calculator", name: "Calculator" }],
    openApp: async () => { state.apps.push({ id: 7, app: "Calculator", appId: "com.apple.calculator", title: "Calculator", x: 0, y: 0, width: 200, height: 300 }); state.front = 7; },
    isAppRunning: async () => state.wasRunning === true,
  };
  return { state, driver };
}

async function setup(t, { dataDir, isAgentGone, clock = { ms: 0 }, made = computer(), more = {} } = {}) {
  const folder = dataDir || await fs.mkdtemp(path.join(os.tmpdir(), "tidy-"));
  const { state, driver } = made;
  const manager = new ScreenControl({
    dataDir: folder, presenceCheckMs: 0, now: () => Date.now() + clock.ms, isEnabled: () => true, getMode: () => "autonomous", isAgentGone,
    tidyPacing: { lookMs: 1, settleMs: 1 }, pick: () => ({ reason: null, driver }),
    ...more,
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

test("the person's tab in front is never closed: the agent's behind it closes, and theirs is in front again", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  await open(THREE[0]);
  state.active = 0;
  assert.deepEqual(await manager.release(A), { closed: true });
  assert.deepEqual(urls(), [MINE]);
  assert.equal(state.active, 0);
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

test("a person who takes the screen during the walk stops it", async (t) => {
  const { manager, state, act, open, urls } = await setup(t);
  await open(THREE[0]);
  await open(THREE[1]);
  await act({ type: "type", text: "noyau trial text" });
  state.takenAt = "move";
  assert.deepEqual(await manager.release(A), { closed: false });
  assert.equal(state.clicked.length, 0);
  assert.equal(urls().length, 3);
});

test("a driver that never answers: the next session is refused after the two bounds, and nothing acts beside the tidy", async (t) => {
  const made = computer();
  const { readDocument } = made.driver;
  let answer = null;
  let isMute = false;
  made.driver.readDocument = () => (isMute ? new Promise((resolve) => { answer = () => resolve(readDocument()); }) : readDocument());
  const { manager, state, open, urls } = await setup(t, { made });
  Object.assign(manager, { tidyWaitMs: 20, tidyStopMs: 20 });
  await open(THREE[0]);
  isMute = true;
  const released = manager.release(A);
  await assert.rejects(manager.acquire("noyau-agent-b"), /Another agent has the screen/);
  // The driver answers at last: the stopped tidy lets go without having pressed anything, and the screen is free.
  isMute = false;
  answer();
  await released;
  assert.equal(state.pressed.includes("Meta+w"), false);
  assert.equal(urls().length, 2);
  await manager.acquire("noyau-agent-b");
});

const later = () => new Promise((resolve) => { setTimeout(resolve, 30); });
const sameAsFirst = () => ({ url: THREE[0], title: `Title of ${THREE[0]}`, fields: [] });
// The same page each time in a new tab: the person's tab is in front between two openings.
const openThrice = async (state, open) => {
  for (let turn = 0; turn < 3; turn += 1) {
    state.active = 0;
    await open(THREE[0]);
  }
};
const journal = async (manager) => {
  await manager.logOf("tidy").queue;
  return (await fs.readFile(path.join(manager.root, "tidy.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
};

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

test("copies of a page all stay once the person used the computer", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  await openThrice(state, open);
  await later();
  state.idleMs = 10;
  await manager.release(A);
  assert.equal(urls().length, 4);
  assert.equal((await journal(manager)).filter((line) => line.details.reason === "touched").length, 3);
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

test("a project's page is closed after its answer was read on it, and in no other case", async (t) => {
  const inProject = { markWindows: async (windows) => windows.map((window) => ({ ...window, project: "coin" })) };
  const answer = { type: "type", text: "card text" };
  const other = { type: "type", text: "something else" };
  const cases = [
    // Left: the person's tab, and the page typed in when it is kept.
    ["read on the page", {}, [answer], true, 1],
    ["not read on the page", {}, [answer], false, 2],
    ["another text too", {}, [answer, other], true, 2],
    ["another tab when read", { moves: true }, [answer], true, 2],
    ["the person's browser", { personal: true }, [answer], true, 2],
  ];
  for (const [name, { moves, personal }, actions, isRead, left] of cases) {
    const { manager, state, act, open, urls } = await setup(t, { more: { ...(personal ? {} : inProject), cardOfWrite: (_id, action) => (action.text === "card text" ? "card-1" : null) } });
    await open(THREE[0]);
    await open(THREE[1]);
    for (const action of actions) await act(action);
    const shown = state.active;
    if (moves) state.active = shown - 1;
    if (isRead) await manager.confirmWrite(A, "card-1");
    state.active = shown;
    await manager.release(A);
    assert.equal(urls().length, left, name);
  }
});

test("a project's post asked for again is shown where it is, unless something was written in it", async (t) => {
  const more = { markWindows: async (windows) => windows.map((window) => ({ ...window, project: "coin" })), browserOfPage: async () => "coin", postOf: (url) => (url.includes("a.example") ? url : null) };
  const cases = [
    ["only read", () => {}, 3],
    ["typed in", async (_state, act) => { await act({ type: "type", text: "half a reply" }); }, 4],
    ["a filled field", (state) => { state.tabs[1].fields = [{ label: "Reply", isFilled: true }]; }, 4],
  ];
  for (const [name, change, tabs] of cases) {
    const { state, act, open, urls } = await setup(t, { more });
    await open(THREE[0]);
    await change(state, act);
    await open(THREE[1]);
    await open(THREE[0]);
    assert.equal(urls().length, tabs, name);
    assert.equal(state.tabs[state.active].url, THREE[0], name);
  }
});

test("a link clicked in a tab that may be the person's never moves what tidying holds", async (t) => {
  const made = computer();
  made.driver.button = async (_name, isDown) => { if (isDown) made.state.tabs[made.state.active] = page("https://a.example/next", { title: `Title of ${MINE}` }); };
  const { manager, state, act, open } = await setup(t, { made });
  await open(THREE[0]);
  await later();
  state.idleMs = 10;
  await act({ type: "click", x: 500, y: 400 });
  assert.equal((await manager.ledger.of(A))[0].url, THREE[0]);
});

test("a page already in front before the agent asked for it stays, whatever it is titled", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  state.tabs[0] = page(THREE[0], { title: "Their own title" });
  await open(THREE[0]);
  await manager.release(A);
  assert.equal(urls().length, 2);
});

test("with another tab under the title of a page opened once, neither is clicked on", async (t) => {
  const { manager, state, open } = await setup(t);
  await open(THREE[0]);
  state.tabs.push(sameAsFirst());
  state.active = 0;
  await manager.release(A);
  assert.deepEqual(state.clicked, []);
});
