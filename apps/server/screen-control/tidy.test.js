// SPDX-License-Identifier: AGPL-3.0-only
// The wiring: what an agent opens through its screen is closed when it is done, and nothing of the person's.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ScreenControl } from "./manager.js";
import { isPopup, isWriting } from "./tidy.js";
import { FORGOTTEN_AFTER_MS, isNoTitle, plainTitle } from "./agent-windows.js";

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

test("the person's tab in front is never closed: the agent's behind it closes, and theirs is in front again", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  await open(THREE[0]);
  state.active = 0;
  assert.deepEqual(await manager.release(A), { closed: true });
  assert.deepEqual(urls(), [MINE]);
  assert.equal(state.active, 0);
});

test("a second address on the same site opens its own tab: two opened, two closed", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  await open("https://a.example/1");
  await open("https://a.example/2");
  assert.deepEqual(urls(), [MINE, "https://a.example/1", "https://a.example/2"]);
  assert.deepEqual(state.pressed, []);
  await manager.release(A);
  assert.deepEqual(urls(), [MINE]);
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
  assert.equal((await journal(manager)).filter((line) => line.details.reason === "touched").length, 3);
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

// Read on the founder's Mac on 2027-01-01 (0.397.0): the title of the window, then the label of its tab.
const MEASURED = [
  ["IANA-managed Reserved Domains - Google Chrome", "IANA-managed Reserved Domains"],
  ["Search - Wiktionary, the free dictionary - Google Chrome", "Search - Wiktionary, the free dictionary"],
  ["IANA-managed Reserved Domains", "IANA-managed Reserved Domains"],
  ["rfc-editor.org/rfc/rfc2606.html", "rfc-editor.org/rfc/rfc2606.html"],
];
// Not measured there: what other browsers, profiles and private windows are documented to add.
const DOCUMENTED = [
  "Inbox - Google Chrome \u2013 Alex", "Inbox - Google Chrome (Incognito)", "Inbox - Google Chrome (Navigation priv\u00e9e)",
  "Inbox \u2014 Mozilla Firefox", "Inbox \u2014 Private Browsing", "Inbox \u2014 Navigation priv\u00e9e", "Inbox - Brave",
  "Inbox - Personal - Microsoft\u200b Edge", "Inbox - Profile 2 - Microsoft Edge", "(3) Inbox - Chromium",
];

test("a window's title and its tab's compare, whatever the browser adds to the first", () => {
  for (const [window, tab] of MEASURED) assert.equal(plainTitle(window), plainTitle(tab), window);
  for (const window of DOCUMENTED) assert.equal(plainTitle(window), "Inbox", window);
  // A page's own dashes stay.
  assert.equal(plainTitle("Search - Wiktionary, the free dictionary"), "Search - Wiktionary, the free dictionary");
  for (const title of ["Mozilla Firefox", "Google Chrome", ""]) assert.equal(isNoTitle(title), true, title);
  assert.equal(isNoTitle("Example Domains"), false);
});

test("Chrome: its window is titled with its name, its tabs are not, and the pages close", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  state.suffix = " - Google Chrome";
  for (const url of THREE) await open(url);
  assert.deepEqual(await manager.release(A), { closed: true });
  assert.deepEqual(urls(), [MINE]);
});

test("a page kept in front hides none behind it, and the tab in front at the start is in front again", async (t) => {
  for (const front of ["typed", "person"]) {
    const { manager, state, act, open, urls } = await setup(t);
    await open(THREE[0]);
    await open(THREE[1]);
    await act({ type: "type", text: "noyau trial text" });
    if (front === "person") state.active = 0;
    const shown = state.tabs[state.active].url;
    const done = await manager.release(A);
    assert.deepEqual(urls(), [MINE, THREE[1]], front);
    assert.equal(state.tabs[state.active].url, shown, front);
    assert.match(done.note, /^One page or window you opened stays open/, front);
  }
});

test("the trial of 2027-01-01: a read page closes behind a filled one and a copy of the person's page", async (t) => {
  const { manager, state, act, open, urls } = await setup(t);
  state.tabs.push(page("https://person.example/rfc"));
  await open(THREE[0]);
  await open(THREE[1]);
  await act({ type: "type", text: "noyau trial text" });
  await open("https://person.example/rfc");
  await manager.release(A);
  assert.deepEqual(urls(), [MINE, "https://person.example/rfc", THREE[1], "https://person.example/rfc"]);
  assert.equal(state.clicked.includes("https://person.example/rfc"), true);
});

test("an alert over the tab strip is never clicked: the page behind stays", async (t) => {
  const { manager, state, act, open, urls } = await setup(t);
  await open(THREE[0]);
  await open(THREE[1]);
  await act({ type: "type", text: "noyau trial text" });
  state.apps = [{ id: 9, app: "UserNotificationCenter", appId: "com.apple.UserNotificationCenter", title: "UserNotificationCenter", x: 0, y: 0, width: 1000, height: 100 }];
  await manager.release(A);
  assert.equal(state.clicked.length, 0);
  assert.equal(urls().length, 3);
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

test("done counts the tabs still there, not the ledger: one closed by hand is not announced", async (t) => {
  const { manager, state, act, open } = await setup(t);
  await open(THREE[0]);
  await open(THREE[1]);
  await act({ type: "type", text: "noyau trial text" });
  // By hand: the first page goes, the filled one stays in front.
  state.tabs.splice(1, 1);
  state.active = 1;
  const done = await manager.release(A);
  assert.match(done.note, /^One page or window you opened stays open/);
  assert.deepEqual((await journal(manager)).map((line) => line.action).sort(), ["gone", "kept"]);
});

// Firefox on a Mac keeps the window titled "Mozilla Firefox" for a page without a title, whose tab shows the address.
test("a page the window never names stays, and done says so", async (t) => {
  const made = computer();
  const { chromeWindows } = made.driver;
  made.driver.chromeWindows = async () => (await chromeWindows()).map((window) => ({ ...window, title: "Mozilla Firefox" }));
  const { manager, open, urls } = await setup(t, { made });
  await open(THREE[0]);
  assert.match((await manager.release(A)).note, /^One page or window you opened stays open/);
  assert.equal(urls().length, 2);
});

// Measured on the founder's Mac on 2027-01-01: the window list leaves Notification Center out, the hit test names it.
test("a notification banner over the tab, which only the system's hit test names, is never clicked", async (t) => {
  const made = computer();
  made.driver.windowAt = async () => ({ id: 27, app: "Notification Center", appId: "com.apple.notificationcenterui", title: "Notification Center" });
  const { manager, state, act, open, urls } = await setup(t, { made });
  await open(THREE[0]);
  await open(THREE[1]);
  await act({ type: "type", text: "noyau trial text" });
  await manager.release(A);
  assert.equal(state.clicked.length, 0);
  assert.equal(urls().length, 3);
});

// Measured on the founder's Mac on 2027-01-01: Chrome's autofill window (180x67) was named active over a filled field.
test("a popup of the browser over the page stops neither the walk nor the tab put back", async (t) => {
  const made = computer();
  const { windows } = made.driver;
  made.driver.windows = async () => {
    const list = await windows();
    if (!made.state.popup) return list;
    return [{ id: 42, app: "Firefox", appId: "org.mozilla.firefox", title: "", isActive: true, x: 600, y: 400, width: 180, height: 67 }, ...list.map((window) => ({ ...window, isActive: false }))];
  };
  const { manager, state, act, open, urls } = await setup(t, { made });
  await open(THREE[0]);
  await open(THREE[1]);
  await act({ type: "type", text: "noyau trial text" });
  state.popup = true;
  await manager.release(A);
  assert.deepEqual(urls(), [MINE, THREE[1]]);
  assert.equal(state.tabs[state.active].url, THREE[1]);
  assert.equal((await journal(manager)).find((line) => line.action === "kept").details.reason, "typed");
});

// Measured there too: Firefox's tooltip (187x31) under the tab just clicked stays named active whatever is focused.
test("a tooltip that stays over the browser does not stop the other window from being counted", async (t) => {
  const made = computer();
  const { windows } = made.driver;
  made.driver.windows = async () => {
    const list = (await windows()).map((window) => ({ ...window, isActive: false })).sort((a, b) => (b.id === made.state.front) - (a.id === made.state.front));
    return [{ id: 42, app: "Firefox", appId: "org.mozilla.firefox", title: "Firefox", isActive: true, x: 700, y: 300, width: 187, height: 31 }, ...list];
  };
  made.state.other = page("https://person.example/other");
  const { manager, open, urls } = await setup(t, { made });
  await open(THREE[0]);
  assert.deepEqual(await manager.release(A), { closed: true });
  assert.deepEqual(urls(), [MINE]);
});

test("a page that stays and changed its title is still announced and still in the ledger, behind or in front", async (t) => {
  for (const [where, isTyped] of [["front", true], ["behind", true], ["front", false]]) {
    const { manager, state, act, open, folder } = await setup(t);
    await open(THREE[0]);
    if (isTyped) await act({ type: "type", text: "noyau trial text" });
    state.tabs[1].title = "Draft saved";
    if (where === "behind") state.active = 0;
    const done = await manager.release(A);
    const name = `${where}, ${isTyped ? "typed" : "read"}`;
    assert.match(done.note, /^One page or window you opened stays open/, name);
    const { windows } = JSON.parse(await fs.readFile(path.join(folder, "screen-control", "windows.json"), "utf8"));
    assert.deepEqual(windows.map((entry) => [entry.url, entry.title]), [[THREE[0], `Title of ${THREE[0]}`]], name);
    assert.deepEqual((await journal(manager)).map((line) => line.action), ["kept"], name);
  }
});

// Two sessions back to back: the server releases one without waiting, and the next one asks for the screen at once.
test("the next session waits for the tidy to end, and only then acts", async (t) => {
  const { manager, state, open, urls } = await setup(t);
  for (const url of THREE) await open(url);
  const released = manager.release(A);
  const next = await manager.acquire("noyau-agent-b");
  assert.deepEqual(urls(), [MINE]);
  const pressed = state.pressed.length;
  await next.act("agent", { type: "press", key: "Tab" });
  assert.deepEqual(state.pressed.slice(pressed), ["Tab"]);
  assert.deepEqual(await released, { closed: true });
});

test("a tidy that lasts too long stops and leaves the screen to the next session", async (t) => {
  const made = computer();
  const { readDocument } = made.driver;
  let isSlow = false;
  made.driver.readDocument = async () => {
    if (isSlow) await new Promise((resolve) => { setTimeout(resolve, 60); });
    return readDocument();
  };
  const { manager, state, open, urls } = await setup(t, { made });
  manager.tidyWaitMs = 20;
  await open(THREE[0]);
  isSlow = true;
  const released = manager.release(A);
  await manager.acquire("noyau-agent-b");
  assert.equal(state.pressed.includes("Meta+w"), false);
  assert.equal(urls().length, 2);
  assert.match((await released).note, /stays open/);
});

test("an account check that asks closes its own tab, and only that one", async (t) => {
  const { manager, urls } = await setup(t);
  const check = await manager.acquire("noyau-check-1f2e");
  await check.act("agent", { type: "open", url: THREE[0] });
  await manager.tidySession("noyau-check-1f2e");
  await manager.release("noyau-check-1f2e");
  assert.deepEqual(urls(), [MINE]);
});

test("a check that does not ask leaves its tab to the person for good, restart and sweep included", async (t) => {
  const { manager, state, urls, folder, clock } = await setup(t, { isAgentGone: () => true });
  const check = await manager.acquire("noyau-check-1f2e");
  await check.act("agent", { type: "open", url: THREE[0] });
  await manager.release("noyau-check-1f2e");
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(folder, "screen-control", "windows.json"), "utf8")).windows, []);
  clock.ms += 2 * FORGOTTEN_AFTER_MS;
  state.idleMs = 2 * FORGOTTEN_AFTER_MS;
  await manager.tidyForgotten();
  assert.deepEqual(urls(), [MINE, THREE[0]]);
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

test("a tidy told to stop does not go on to the browser's other windows", async (t) => {
  const made = computer();
  const focused = [];
  const { focusWindow } = made.driver;
  let isStopped = false;
  made.driver.focusWindow = async (id) => { focused.push(id); return focusWindow(id); };
  made.state.other = page("https://person.example/other");
  const { manager, state, open } = await setup(t, { made });
  await open(THREE[0]);
  const { readPage } = made.driver;
  made.driver.readPage = async () => {
    if (!isStopped) { isStopped = true; manager.sessions.get(A).isTidyOver = true; }
    return readPage();
  };
  await manager.release(A);
  assert.equal(focused.includes(2), false);
  assert.equal(state.pressed.includes("Meta+w"), false);
});

// The sizes a Mac gave on 2027-01-01, in screen pixels (1.5 times the screenshots): a preview of a tab is 181 px tall.
const popupOver = (made, size) => {
  const { windows, chromeWindows } = made.driver;
  made.driver.windows = async () => {
    const list = await windows();
    if (!made.state.popup) return list;
    const ordered = list.map((window) => ({ ...window, isActive: false })).sort((a, b) => (b.id === made.state.front) - (a.id === made.state.front));
    return [{ id: 42, app: "Firefox", appId: "org.mozilla.firefox", title: "Firefox", isActive: true, x: 700, y: 60, ...size }, ...ordered];
  };
  // With the popup holding the keyboard, no page is named as the one shown.
  made.driver.chromeWindows = async () => (await chromeWindows()).map((window) => ({ ...window, active: window.active && !made.state.isUnnamed }));
};

test("a preview of a tab over the browser is not one of its windows", async (t) => {
  const made = computer();
  popupOver(made, { width: 280, height: 181, layer: 101 });
  made.state.other = page("https://person.example/other");
  const { manager, state, open, urls } = await setup(t, { made });
  state.popup = true;
  await open(THREE[0]);
  assert.deepEqual(await manager.release(A), { closed: true });
  assert.deepEqual(urls(), [MINE]);
  assert.equal(state.front, 1);
});

test("a text typed while a popup hides which page is shown is still noted", async (t) => {
  const made = computer();
  popupOver(made, { width: 270, height: 100 });
  const { manager, state, act, open, urls } = await setup(t, { made });
  await open(THREE[0]);
  Object.assign(state, { popup: true, isUnnamed: true });
  await act({ type: "type", text: "noyau trial text" });
  Object.assign(state, { popup: false, isUnnamed: false });
  await manager.release(A);
  assert.equal(urls().length, 2);
  assert.equal((await journal(manager))[0].details.reason, "typed");
});

// Windows as read on a Mac on 2027-01-01, in the measure of the 1280 wide screenshots; a driver counts in screen pixels,
// 1, 1.5 (that Mac) or 2 times as much.
const measured = (scale) => [
  ["popup", "Firefox", "Firefox", 101, 167, 29], ["popup", "Firefox", "Firefox", 101, 187, 121], ["popup", "Google Chrome", "Google Chrome", 0, 180, 67],
  ["window", "Firefox", "App Store Connect", 0, 853, 641], ["window", "Firefox", "Mozilla Firefox", 0, 853, 641],
  ["window", "Google Chrome", "IANA-managed Reserved Domains - Google Chrome", 0, 800, 641],
  // A small window of the person with a title of its own is a window.
  ["window", "Google Chrome", "Notes - Google Chrome", 0, 180, 67],
].map(([kind, app, title, layer, width, height], id) => ({ kind, id: id + 1, app, appId: app, title, layer, width: width * scale, height: height * scale }));

test("a popup of a browser is known by what it is, at any scale of the screen", () => {
  for (const scale of [1, 1.5, 2]) {
    const windows = measured(scale);
    for (const window of windows) assert.equal(isPopup(window, windows), window.kind === "popup", `${scale}x ${window.title} ${window.width}`);
  }
});

test("typing, a printable key, a paste and a cut all write; moving about does not", () => {
  for (const key of ["a", "Shift+A", "Space", "Backspace", "Delete", "Meta+v", "Control+v", "Control+Shift+V", "Meta+x", "Shift+Insert", "Ctrl+v", "Del", "Alt+Backspace"]) assert.equal(isWriting({ type: "press", key }), true, key);
  for (const key of ["Enter", "Tab", "Escape", "ArrowDown", "PageDown", "Meta+l", "Control+w", "F5"]) assert.equal(isWriting({ type: "press", key }), false, key);
  assert.equal(isWriting({ type: "type" }), true);
  assert.equal(isWriting({ type: "click" }), false);
});

test("a paste marks the page, and a text whose page cannot be told keeps every page of that browser", async (t) => {
  for (const action of [{ type: "press", key: "Meta+v" }, { type: "type", text: "noyau trial text" }]) {
    const made = computer();
    popupOver(made, { width: 270, height: 100, layer: 101 });
    const { manager, state, act, open, urls } = await setup(t, { made });
    await open(THREE[0]);
    await open(THREE[1]);
    const isUnnamed = action.type === "type";
    Object.assign(state, { popup: isUnnamed, isUnnamed });
    await act(action);
    Object.assign(state, { popup: false, isUnnamed: false });
    await manager.release(A);
    assert.equal(urls().length, isUnnamed ? 3 : 2, action.type);
  }
});
