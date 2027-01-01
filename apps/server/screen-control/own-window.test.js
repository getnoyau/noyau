// SPDX-License-Identifier: AGPL-3.0-only
// An agent's pages live in a window of its own: one working tab, all closed when it is done, nothing of the person's touched.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ScreenControl } from "./manager.js";
import { tabLine } from "./own-window.js";
import { newWindowIn } from "./tidy.js";

const A = "noyau-agent-a";
const MINE = "https://person.example/inbox";
const SITES = ["https://a.example/1", "https://b.example/2", "https://c.example/3", "https://d.example/4"];
const MINUTE = 60_000;
const page = (url, extra = {}) => ({ url, title: url ? `Title of ${url}` : "New Tab", fields: [], ...extra });

// A Mac whose browser has any number of windows, in the order they were last in front.
function computer() {
  const state = { windows: [{ id: 1, tabs: [page(MINE)], active: 0 }], nextId: 2, pressed: [], point: null, idleMs: 10 * MINUTE };
  const front = () => state.windows[0];
  const shown = (window) => window.tabs[window.active];
  const raise = (id) => { const at = state.windows.findIndex((one) => one.id === id); if (at >= 0) state.windows.unshift(...state.windows.splice(at, 1)); return at >= 0; };
  const driver = {
    id: "macos", hearsPerson: true, open: async (listener) => { state.input = listener; }, close: () => {}, keepAwake: () => {}, releaseAll: async () => {},
    size: async () => ({ widthPx: 1000, heightPx: 800 }), isLocked: async () => Boolean(state.isLocked), pointer: async () => ({ x: 1, y: 1 }), isPasswordFocused: async () => false,
    move: async (point) => { state.point = point; },
    button: async (_name, isDown) => {
      if (!isDown) return;
      const at = Math.round((state.point.x - 20) / 50);
      if (state.point.y === 35 && front().tabs[at]) front().active = at;
      else if (state.point.y !== 35) state.onClick?.(front());
    },
    type: async () => {},
    press: async (key) => {
      state.pressed.push(key);
      if (key === "Enter") state.onEnter?.(front());
      if (key === "Meta+w" && shown(front()).isSticky) state.onSticky?.(shown(front()));
      if (key !== "Meta+w" || shown(front()).isSticky) return;
      front().tabs.splice(front().active, 1);
      front().active = Math.max(0, front().active - 1);
      if (!front().tabs.length) state.windows.shift();
    },
    // In the Dock a window has another number, and the one behind it is in front.
    windows: async () => state.windows.map((window) => (window.id === state.awayId
      ? { id: 1e9, app: "Firefox", appId: "org.mozilla.firefox", title: shown(window).title, isActive: false, isMinimized: true, x: 0, y: 0, width: 0, height: 0 }
      : { id: window.id, app: "Firefox", appId: "org.mozilla.firefox", title: shown(window).title, isActive: window === state.windows.find((one) => one.id !== state.awayId), x: 0, y: 0, width: 1000, height: 800 })),
    focusWindow: async (id) => {
      state.onRead?.();
      if (id !== 1e9) return raise(id);
      const was = state.awayId;
      state.awayId = null;
      return raise(was);
    },
    closeWindow: async () => false,
    chromeWindows: async () => state.windows.map((window, at) => ({ url: shown(window).url, title: shown(window).title, active: at === 0 })),
    readDocument: async () => ({ hasGap: false, ...shown(front()) }),
    readPage: async () => ({ isPartial: Boolean(state.isUnread), controls: [...front().tabs.map((tab, at) => ({ tag: "input", type: "radio", label: tab.title, checked: at === front().active, x: 20 + at * 50, y: 35 })), ...(shown(front()).controls || [])] }),
    personIdleMs: async () => state.idleMs,
    browserId: async () => "org.mozilla.firefox",
    newWindow: async () => { state.windows.unshift({ id: state.nextId, tabs: [page("")], active: 0 }); state.nextId += 1; return state.windows[0].id; },
  };
  return { state, driver };
}

async function setup(t, more = {}) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "own-window-"));
  const { state, driver } = computer();
  if (more.hasOwnWindow === false) delete driver.newWindow;
  const clock = { ms: 0 };
  const manager = new ScreenControl({
    dataDir: folder, presenceCheckMs: 0, now: () => Date.now() + clock.ms, isEnabled: () => true, getMode: () => "autonomous",
    tidyPacing: { lookMs: 1, settleMs: 1 }, pick: () => ({ reason: null, driver }), ...more,
    openPage: async (_id, url) => { const [window] = state.windows; if (state.isChrome && !window.tabs[window.active].url) window.tabs.pop(); window.tabs.push(page(url)); window.active = window.tabs.length - 1; return new URL(url).origin; },
  });
  t.after(async () => {
    await manager.closeAll();
    clearInterval(manager.sweeper);
    await fs.rm(folder, { recursive: true, force: true });
  });
  const act = async (action) => (await manager.acquire(A)).act("agent", action);
  const open = (url, extra = {}) => act({ type: "open", url, ...extra });
  const own = () => state.windows.find((window) => window.id === 2)?.tabs.map((tab) => tab.url) || [];
  const persons = () => state.windows.find((window) => window.id === 1).tabs.map((tab) => tab.url);
  const at = (url) => state.windows.flatMap((window) => window.tabs).find((tab) => tab.url === url);
  // The screen given back without `done`, then a later pass.
  const pass = async (minutes) => {
    for (const session of [...manager.sessions.values()]) await manager.leaveScreen(session);
    clock.ms += minutes * MINUTE;
    // Nobody at the computer but for what the test says.
    state.idleMs += minutes * MINUTE;
    manager.tidiedAtMs = -Infinity;
    await manager.tidyForgotten();
  };
  // The person uses the computer now.
  const touch = () => { state.idleMs = 0; clock.ms += 1000; };
  return { manager, state, clock, act, open, own, persons, at, pass, touch };
}

test("twelve openings on three sites are one tab in a window of its own, then none after done", async (t) => {
  const { manager, state, open, own, persons } = await setup(t);
  for (let turn = 0; turn < 12; turn += 1) {
    await open(SITES[turn % 3]);
    assert.deepEqual(own(), [SITES[turn % 3]]);
  }
  assert.deepEqual(persons(), [MINE]);
  assert.deepEqual(await manager.release(A), { closed: true });
  assert.deepEqual(state.windows.map((window) => window.id), [1]);
  assert.deepEqual(persons(), [MINE]);
  assert.equal((await manager.ledger.load()).length, 0);
});

test("Chrome loads the first address in the blank tab: one tab all the same, closed after done, also with the person at the computer", async (t) => {
  for (const isThere of [false, true]) {
    const { manager, state, open, own, persons, touch } = await setup(t);
    state.isChrome = true;
    if (isThere) touch();
    await open(SITES[0]);
    assert.deepEqual(own(), [SITES[0]]);
    await open(SITES[1]);
    assert.deepEqual(own(), [SITES[1]]);
    await manager.release(A);
    assert.deepEqual([own(), persons()], [[], [MINE]]);
  }
});

test("the tabs of a page's own menu are not the browser's: never clicked, and the page closes", async (t) => {
  const { manager, state, open, own, at } = await setup(t);
  await open(SITES[0]);
  at(SITES[0]).controls = ["Docs", "Tools"].map((label, index) => ({ tag: "input", type: "radio", label, checked: false, x: 300 + index * 60, y: 135 }));
  let clicks = 0;
  state.onClick = () => { clicks += 1; };
  await open(SITES[1]);
  assert.deepEqual(own(), [SITES[1]]);
  await manager.release(A);
  assert.deepEqual([own(), clicks], [[], 0]);
});

test("the browser's tabs are the topmost line, or the column of a browser that lists them down the side", () => {
  const at = (x, y) => ({ x, y });
  const ofPage = [at(698, 135), at(758, 135)];
  assert.deepEqual(tabLine([at(582, 34), at(741, 34), ...ofPage]), [at(582, 34), at(741, 34)]);
  assert.deepEqual(tabLine([at(60, 90), at(60, 126), at(60, 162), ...ofPage]), [at(60, 90), at(60, 126), at(60, 162)]);
  assert.deepEqual(tabLine([at(582, 34), at(582, 135)]), [at(582, 34)]);
  assert.deepEqual(tabLine([]), []);
});

test("the new window is found under the browser's tooltip, which is the active one", () => {
  const chrome = (id, title, width, height, isActive = false) => ({ id, title, width, height, isActive, app: "Google Chrome", appId: "com.google.Chrome", layer: 0 });
  const list = [chrome(3, "Google Chrome", 180, 53, true), chrome(2, "New Tab", 800, 641), chrome(1, "Mine", 800, 641)];
  assert.equal(newWindowIn(list, "com.google.Chrome", new Set([1]))?.id, 2);
  // Only the tooltip is new.
  assert.equal(newWindowIn([list[0], list[2]], "com.google.Chrome", new Set([1])), null);
});

test("an address already there is shown again, and nothing is loaded", async (t) => {
  const { state, open, own } = await setup(t);
  await open(SITES[0]);
  await open(SITES[1], { second: "to compare" });
  await open(SITES[0]);
  assert.deepEqual(own(), [SITES[0], SITES[1]]);
  assert.equal(state.windows[0].active, 0);
});

test("a page that loaded is not opened a second time when the window cannot be read after", async (t) => {
  const { manager, state, open } = await setup(t);
  await open(SITES[0]);
  const { ledger } = manager;
  const update = ledger.update.bind(ledger);
  ledger.update = async (...args) => {
    if (state.windows.some((window) => window.tabs.some((tab) => tab.url === SITES[1]))) throw new Error("no answer");
    return update(...args);
  };
  await open(SITES[1]);
  ledger.update = update;
  assert.equal(state.windows.flatMap((window) => window.tabs).filter((tab) => tab.url === SITES[1]).length, 1);
  await manager.release(A);
  assert.deepEqual(state.windows.map((window) => window.id), [1]);
});

test("a page with a text still in it is not given up for the next address", async (t) => {
  const { act, open, own, at } = await setup(t);
  await open(SITES[0]);
  await act({ type: "type", text: "half a reply" });
  at(SITES[0]).fields = [{ label: "Reply", isFilled: true }];
  await open(SITES[1]);
  assert.deepEqual(own(), [SITES[0], SITES[1]]);
});

test("never more than three tabs: the fourth closes the oldest", async (t) => {
  const { open, own } = await setup(t);
  for (const url of SITES) await open(url, { second: "to compare" });
  assert.deepEqual(own(), SITES.slice(1));
});

test("typed text keeps a tab only while it is in a field", async (t) => {
  const filled = [{ label: "Search", isFilled: true }];
  const cases = [
    ["still in the field", async ({ at }) => { at(SITES[0]).fields = filled; }, 1],
    ["the field is empty", async () => {}, 0],
    ["the page changed address after Enter", async ({ act, state }) => {
      state.onEnter = (window) => { window.tabs[window.active] = page("https://a.example/results", { fields: filled }); };
      await act({ type: "press", key: "Enter" });
    }, 0],
  ];
  for (const [name, change, left] of cases) {
    const made = await setup(t);
    await made.open(SITES[0]);
    await made.act({ type: "type", text: "noyau" });
    await change(made);
    const done = await made.manager.release(A);
    assert.equal(made.own().length, left, name);
    assert.equal(Boolean(done.note), left > 0, name);
  }
});

test("left without done: closed ten minutes after the turn, an hour when the agent still works", async (t) => {
  for (const isWorking of [false, true]) {
    const { open, own, pass } = await setup(t, { isAgentWorking: async () => isWorking });
    await open(SITES[0]);
    await pass(9);
    assert.equal(own().length, 1);
    await pass(2);
    assert.equal(own().length, isWorking ? 1 : 0);
    await pass(50);
    assert.equal(own().length, 0);
  }
});

test("in doubt for two hours, a page only the agent used is closed", async (t) => {
  const { manager, act, open, own, at, pass } = await setup(t);
  await open(SITES[0]);
  await act({ type: "type", text: "half a reply" });
  at(SITES[0]).fields = [{ label: "Reply", isFilled: true }];
  await manager.release(A);
  await pass(60);
  assert.equal(own().length, 1);
  await pass(61);
  assert.equal(own().length, 0);
});

test("a tab the person opened in the agent's window, or went on using, is never closed nor left for another address", async (t) => {
  const opened = await setup(t);
  await opened.open(SITES[0]);
  opened.touch();
  opened.state.windows[0].tabs.push(page("https://person.example/mail"));
  opened.state.windows[0].active = 1;
  await opened.open(SITES[1]);
  await opened.manager.release(A);
  await opened.pass(180);
  assert.deepEqual(opened.own(), ["https://person.example/mail"]);

  for (const change of [{ url: "https://a.example/theirs", title: "Theirs" }, { fields: [{ label: "Reply", isFilled: true }] }]) {
    const used = await setup(t);
    await used.open(SITES[0]);
    used.touch();
    Object.assign(used.at(SITES[0]), change);
    await used.manager.release(A);
    await used.pass(180);
    assert.equal(used.own().length, 1, JSON.stringify(change));
  }
});

test("a tab that will not close is tried at each pass, said after three, and closed when the person asks", async (t) => {
  const { manager, state, open, own, at, pass } = await setup(t);
  await open(SITES[0]);
  at(SITES[0]).isSticky = true;
  await manager.release(A);
  assert.equal((await manager.leftTabs()).count, 0);
  await pass(11);
  await pass(11);
  assert.deepEqual(await manager.leftTabs(), { count: 1, stuck: [{ id: (await manager.ledger.load())[0].id, sessionId: A, sites: ["a.example"], count: 1, why: "leavePage" }], kept: [] });
  assert.equal(own().length, 1);
  at(SITES[0]).isSticky = false;
  state.idleMs = 0;
  assert.equal((await manager.closeLeftTabs()).count, 0);
  assert.equal(own().length, 0);
});

test("a pass that could not look says nothing of a tab that would not close: screen locked, or taken by the person", async (t) => {
  for (const stop of ["isLocked", "isTaken"]) {
    const { manager, state, open, pass } = await setup(t);
    await open(SITES[0]);
    await pass(1);
    if (stop === "isLocked") state.isLocked = true;
    else state.onRead = () => { for (const session of manager.sessions.values()) session.controller = "user"; if (manager.opening) throw new Error("taken"); };
    for (let turn = 0; turn < 5; turn += 1) await pass(61);
    assert.deepEqual(await manager.leftTabs(), { count: 0, stuck: [], kept: [] }, stop);
    Object.assign(state, { isLocked: false, onRead: null });
    await pass(61);
    assert.equal((await manager.ledger.load()).length, 0, stop);
  }
});

test("outside a window of its own, a page is said to be left only when its tab was seen still there", async (t) => {
  for (const isReadable of [true, false]) {
    const { manager, state, act, open, pass } = await setup(t, { hasOwnWindow: false });
    await open(SITES[0]);
    await act({ type: "type", text: "half a reply" });
    await pass(1);
    state.isUnread = !isReadable;
    for (let turn = 0; turn < 4; turn += 1) await pass(61);
    assert.equal((await manager.leftTabs()).count, isReadable ? 1 : 0);
  }
});

// The founder, 1 January 2027: five tabs an agent had typed in, beside Noyau in the same window, one address twice and one tab
// closed by hand since. "Close now" did nothing and said nothing.
test("Close now closes what agents typed in, beside Noyau in front, and says what came of each tab", async (t) => {
  const { manager, state, persons } = await setup(t, { hasOwnWindow: false });
  const urls = ["https://docs.example/list", "https://dev.example/enter", "https://dev.example/enter", "https://dev.example/settings", "https://gone.example/"];
  for (const url of urls) await manager.ledger.opened({ agentId: A, kind: "page", browser: "org.mozilla.firefox", url, title: `Title of ${url}`, hasTyped: true, tries: 3, why: "typed" });
  const [window] = state.windows;
  window.tabs = [page(MINE, { title: "Noyau" }), ...urls.slice(0, 2).map((url) => page(url, { fields: [{ label: "x", isFilled: true }] })), page(urls[3]), page("https://person.example/mail")];
  state.idleMs = 0;
  const { count, result } = await manager.closeLeftTabs();
  assert.deepEqual({ count, result }, { count: 0, result: { closed: 3, gone: 2, left: [], stopped: null } });
  assert.deepEqual(persons(), [MINE, "https://person.example/mail"]);
  assert.equal(window.active, 0);
});

test("Close now leaves a tab that may be the person's, says so, and it can be shown or no longer told", async (t) => {
  const { manager, state } = await setup(t, { hasOwnWindow: false });
  const url = "https://dev.example/enter";
  await manager.ledger.opened({ agentId: A, kind: "page", browser: "org.mozilla.firefox", url, title: `Title of ${url}`, hasTyped: true, tries: 3 });
  const [window] = state.windows;
  window.tabs = [page(MINE, { title: "Noyau" }), page(url), page(url)];
  const { result } = await manager.closeLeftTabs();
  assert.deepEqual([result.closed, result.left.map((one) => [one.sites, one.why])], [0, [[["dev.example"], "twin"]]]);
  assert.equal(window.tabs.length, 3);
  await manager.showLeftTab(result.left[0].id);
  assert.equal(window.tabs[window.active].url, url);
  assert.equal((await manager.muteLeftTab(result.left[0].id)).count, 0);
  await assert.rejects(manager.showLeftTab("other"), /no longer open/);
});

test("Close now answers the browser's own question, and only when it is that question", async (t) => {
  for (const isReal of [true, false]) {
    const { manager, state, open, own, at } = await setup(t);
    await open(SITES[0]);
    Object.assign(at(SITES[0]), { isSticky: true, controls: isReal ? [] : [{ tag: "button", label: "Leave", x: 500, y: 400 }] });
    state.onSticky = (one) => { one.controls = [...one.controls, { tag: "button", label: "Leave page", x: 500, y: 400 }]; };
    state.onClick = (one) => { one.tabs.splice(one.active, 1); if (!one.tabs.length) state.windows.shift(); };
    const entry = (await manager.ledger.load())[0];
    for (const session of [...manager.sessions.values()]) await manager.leaveScreen(session);
    await manager.ledger.update(entry.id, { tries: 3 });
    const { result } = await manager.closeLeftTabs();
    assert.deepEqual([own().length, result.closed, result.left.length], isReal ? [0, 1, 0] : [1, 0, 1]);
  }
});

test("Close now says it was cut short: screen locked", async (t) => {
  const { manager, state, open } = await setup(t);
  await open(SITES[0]);
  for (const session of [...manager.sessions.values()]) await manager.leaveScreen(session);
  await manager.ledger.update((await manager.ledger.load())[0].id, { tries: 3 });
  state.isLocked = true;
  const { result } = await manager.closeLeftTabs();
  assert.deepEqual([result.closed, result.stopped, result.left.length], [0, "locked", 1]);
});

test("a tab the person closed after they were told is no longer told, and no window is touched for it", async (t) => {
  const { manager, state } = await setup(t, { hasOwnWindow: false });
  for (const url of ["https://a.example/1", "https://b.example/2"]) await manager.ledger.opened({ agentId: A, kind: "page", browser: "org.mozilla.firefox", url, title: `Title of ${url}`, hasTyped: true, tries: 3 });
  state.windows[0].tabs = [page(MINE, { title: "Noyau" }), page("https://a.example/1")];
  await manager.forgetToldGone();
  assert.deepEqual((await manager.leftTabs()).stuck.map((one) => one.sites), [["a.example"]]);
  assert.equal(state.windows[0].active, 0);
});

test("pages kept for the person stay, and the app says why", async (t) => {
  const { manager, open, own, pass } = await setup(t);
  await open(SITES[0]);
  await manager.release(A, { isKeeping: true, why: "the form to sign" });
  await pass(600);
  assert.deepEqual(own(), [SITES[0]]);
  assert.deepEqual((await manager.leftTabs()).kept, [{ id: (await manager.ledger.load())[0].id, sessionId: A, sites: ["a.example"], count: 1, why: "the form to sign" }]);
});

test("pages are kept for the person also by an agent that gave the screen back before", async (t) => {
  const { manager, open, own, pass } = await setup(t);
  await open(SITES[0]);
  await pass(1);
  await manager.release(A, { isKeeping: true, why: "the password" });
  await pass(600);
  assert.equal(own().length, 1);
  assert.deepEqual((await manager.leftTabs()).kept.map((one) => one.why), ["the password"]);
});

test("a window the person closed leaves the ledger, one put in the Dock stays and is closed from there", async (t) => {
  const closed = await setup(t);
  await closed.open(SITES[0]);
  await closed.manager.release(A, { isKeeping: true, why: "the form to sign" });
  closed.state.windows.shift();
  await closed.pass(1);
  assert.equal((await closed.manager.ledger.load()).length, 0);

  const away = await setup(t);
  await away.open(SITES[0]);
  away.state.awayId = 2;
  await away.pass(1);
  assert.equal((await away.manager.ledger.load()).length, 1);
  await away.pass(10);
  assert.deepEqual(away.state.windows.map((window) => window.id), [1]);
  assert.equal((await away.manager.ledger.load()).length, 0);
});

test("a window id given to a window of the person's is let go, and nothing is closed", async (t) => {
  const { manager, state, open, pass, touch } = await setup(t);
  await open(SITES[0]);
  touch();
  state.windows.find((window) => window.id === 2).tabs = [page("https://person.example/other")];
  await pass(180);
  assert.equal(state.pressed.filter((key) => key === "Meta+w").length, 1);
  assert.equal((await manager.ledger.load()).length, 0);
});

test("an ask that sends the person to a tab is refused; the Tab key and a plain ask are not", async (t) => {
  const { manager } = await setup(t);
  const session = await manager.acquire(A);
  for (const text of ["Remets l'onglet X au premier plan dans Firefox", "Go to the Instagram tab and type the code", "Vuelve a la pestaña de X", "Wechsle bitte zum Reiter von X"]) await assert.rejects(session.assertAskable(text), /Never send the person to a tab/, text);
  for (const text of ["Tape le code reçu par SMS", "Type your password, press the Tab key, then Enter"]) await session.assertAskable(text);
});
