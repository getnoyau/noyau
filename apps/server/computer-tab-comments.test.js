// SPDX-License-Identifier: AGPL-3.0-only
// Computer tab for comments: whole pages, and the account read in a window of Noyau's own.
import test from "node:test";
import assert from "node:assert/strict";
import { isSamePage } from "./comments/account-browser.js";
import { isSiteAsked } from "./comments/account-readers.js";
import { AGENT, NO_LENT_TAB, serveBrowser, setup } from "./test-support/computer-tab-setup.js";

const WHOLE = { url: "https://x.com/acme/status/12", title: "Post", lines: [{ text: "Same", kind: "text" }, { text: "Same", kind: "text" }, { text: "Reply", kind: "button" }], links: [{ label: "@fan", href: `https://${"me:pass"}@x.com/fan` }], fields: [{ label: "Post text", isFilled: false }], tabs: 1, isTruncated: false, hasGap: false };
test("a page of comments is read to its end, in its order; any other page is read as before", async (t) => {
  const { browser, driver } = await setup(t);
  const read = [];
  driver.readDocument = async () => { read.push("whole"); return driver.whole; };
  driver.whole = WHOLE;
  browser.readsWhole = (_id, url) => url.startsWith("https://x.com/");
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const tab = browser.get(AGENT);
  assert.equal((await tab.read()).text, "Create your shop");
  assert.deepEqual(read, []);
  driver.page = { ...driver.page, url: WHOLE.url };
  await tab.act("agent", { type: "navigate", url: WHOLE.url });
  const shown = await tab.read();
  assert.equal(shown.text, "Same\nSame\nReply");
  assert.deepEqual([shown.lines, shown.links, shown.draftFields], [undefined, undefined, undefined], "what the server keeps for itself");
  const asked = await tab.read({ isWhole: true });
  assert.deepEqual([asked.lines, asked.draftFields, asked.hasGap], [undefined, 0, false], "asked for: the number of filled fields, never what they hold");
  const whole = await tab.readWhole();
  assert.deepEqual([whole.draftFields, whole.hasGap, whole.links[0].href, whole.lines.length], [0, false, "https://x.com/fan", 3]);
  const draftOf = async (extra) => { driver.whole = { ...WHOLE, ...extra }; return (await tab.readWhole()).draftFields; };
  assert.equal(await draftOf({ fields: [{ label: "", isFilled: true }, { label: "", isFilled: false }] }), 1);
  assert.equal(await draftOf({ fields: [{ label: "Password", isFilled: null }] }), null);
  assert.equal(await draftOf({ isTruncated: true }), null);
  assert.equal(whole.dialogs, null, "a reader that says nothing of the windows over a page");
  driver.whole = { ...WHOLE, dialogs: 1, fields: [{ label: "", isFilled: false, inDialog: true, box: { x: 10, y: 20, width: 100, height: 40 } }, { label: "Search", isFilled: false }] };
  const over = await tab.readWhole();
  assert.deepEqual([over.dialogs, over.dialogFields.length, Boolean(over.dialogFields[0].center)], [1, 1, true]);
  const tries = read.length;
  assert.equal(await draftOf({ hasGap: true }), null);
  assert.equal(read.length - tries, 3, "a part that went away while the page loaded is asked for again");
  assert.match((await tab.read()).note, /Only a part of this page could be read/);
  driver.readDocument = undefined;
  assert.deepEqual([(await tab.readWhole()).hasGap, (await tab.readWhole()).text], [true, ""], "a computer that cannot read to the end says so, and mixes nothing");
});

// A desktop with the page of the comment (1), and Chrome windows that open and close.
const PROFILE = "https://www.youtube.com/profile";
const HOW = { isSiteAsked, isSamePage };
async function desktop(t) {
  const { browser, driver, state, screenControl } = await setup(t);
  const chrome = (id, isActive = false, url = PROFILE) => ({ id, url, title: "Same title - Google Chrome", app: "google-chrome", x: 0, y: 0, width: 1280, height: 800, isActive });
  const world = { windows: [chrome(1, true, WHOLE.url), chrome(5, false, "https://mail.example/draft")], closed: [], tabs: 1, opens: () => [chrome(9)], chrome };
  const show = (id) => { world.windows = world.windows.map((window) => ({ ...window, isActive: window.id === id })); };
  Object.assign(driver, {
    windows: async () => world.windows, focusWindow: async (id) => { show(id); return true; },
    closeWindow: async (id) => { world.closed.push(id); world.windows = world.windows.filter((window) => window.id !== id); return true; },
    readDocument: async () => ({ ...WHOLE, tabs: world.tabs, url: world.windows.find(({ isActive }) => isActive)?.url }),
  });
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: WHOLE.url } });
  screenControl.openPage = null;
  const session = await browser.get(AGENT).session();
  session.openPage = async (url, _browser, { isNewWindow } = {}) => { state.opened.push([url, isNewWindow]); if (isNewWindow) { const opened = world.opens(); world.windows.push(...opened); if (opened[0]) show(opened[0].id); } return url; };
  state.opened.length = 0;
  return { world, state, tab: browser.get(AGENT), front: () => world.windows.find(({ isActive }) => isActive)?.id };
}

test("the account is read in a window of Noyau's own: that one alone is closed, and the page of the comment comes back", async (t) => {
  const { world, state, tab, front } = await desktop(t);
  await tab.openBeside(PROFILE, HOW);
  assert.equal(front(), 9);
  await tab.goBeside("https://www.youtube.com/channel_switcher");
  world.tabs = 2;
  assert.deepEqual(state.opened, [["https://www.youtube.com/profile", true], ["https://www.youtube.com/channel_switcher", false]]);
  await tab.closeBeside();
  assert.deepEqual([world.closed, front(), tab.url, world.windows.map(({ id }) => id)], [[9], 1, WHOLE.url, [1, 5]]);
  await tab.closeBeside();
  assert.deepEqual(world.closed, [9], "closed once");
});

test("a window that is not surely Noyau's is never closed, and nothing goes on without the page of the comment", async (t) => {
  const two = await desktop(t);
  two.world.opens = () => [two.world.chrome(9), two.world.chrome(10)];
  await assert.rejects(two.tab.openBeside(PROFILE, HOW), { code: "windowUnknown" });
  assert.deepEqual([two.world.closed, two.front()], [[], 1], "both stay open");
  const joined = await desktop(t);
  await joined.tab.openBeside(PROFILE, HOW);
  joined.world.tabs = 2;
  await joined.tab.closeBeside();
  assert.deepEqual([joined.world.closed, joined.front()], [[], 1], "a tab Noyau did not open is in it");
  const unread = await desktop(t);
  await unread.tab.openBeside(PROFILE, HOW);
  unread.world.tabs = null;
  await unread.tab.closeBeside();
  assert.deepEqual(unread.world.closed, []);
  const gone = await desktop(t);
  await gone.tab.openBeside(PROFILE, HOW);
  gone.world.windows = gone.world.windows.filter(({ id }) => id !== 9);
  await assert.rejects(gone.tab.readWhole(), { code: "windowLost" }, "another window is not read in its place");
  const lost = await desktop(t);
  await lost.tab.openBeside(PROFILE, HOW);
  lost.world.windows = lost.world.windows.filter(({ id }) => id !== 1);
  await assert.rejects(lost.tab.closeBeside(), { code: "windowLost" });
});

test("a window that never opens stops the comment", async (t) => {
  const { world, tab, front } = await desktop(t);
  world.opens = () => [];
  let at = 0;
  tab.now = () => { at += 6_000; return at; };
  await assert.rejects(tab.openBeside(PROFILE, HOW), { code: "windowUnknown" });
  assert.deepEqual([world.closed, front()], [[], 1]);
});

test("a window of the person that opens just before ours is never taken for it, nor closed", async (t) => {
  const fake = (it) => { let at = 0; it.tab.now = () => { at += 1_000; return at; }; };
  // Ours never comes; then ours comes late.
  for (const isLate of [false, true]) {
    const it = await desktop(t);
    fake(it);
    it.world.opens = () => [it.world.chrome(9, false, "https://mail.example/new")];
    if (isLate) setTimeout(() => { it.world.windows.push(it.world.chrome(10)); }, 1_200);
    await assert.rejects(it.tab.openBeside(PROFILE, HOW), { code: "windowUnknown" });
    await it.tab.closeBeside();
    assert.deepEqual([it.world.closed, it.front()], [[], 1]);
  }
  const signIn = await desktop(t);
  signIn.world.opens = () => [signIn.world.chrome(9, false, "https://accounts.google.com/v3/signin")];
  await signIn.tab.openBeside(PROFILE, HOW);
  await signIn.tab.closeBeside();
  assert.deepEqual(signIn.world.closed, [9], "the sign-in page of the site is still ours");
  const moved = await desktop(t);
  await moved.tab.openBeside(PROFILE, HOW);
  moved.world.windows.find(({ id }) => id === 9).url = "https://mail.example/draft";
  await moved.tab.closeBeside();
  assert.deepEqual([moved.world.closed, moved.front()], [[], 1], "looked at again just before it is closed");
  const joined = await desktop(t);
  await joined.tab.openBeside(PROFILE, HOW);
  joined.world.windows.push(joined.world.chrome(12));
  await joined.tab.closeBeside();
  assert.deepEqual([joined.world.closed, joined.front()], [[], 1], "two new windows: either could be the person's");
});

test("the page of the comment is brought in front before the account is read, whatever window was there", async (t) => {
  const it = await desktop(t);
  const show = (id) => { it.world.windows = it.world.windows.map((window) => ({ ...window, isActive: window.id === id })); };
  show(5);
  await it.tab.openBeside(PROFILE, HOW);
  await it.tab.closeBeside();
  assert.deepEqual([it.world.closed, it.front(), it.tab.url], [[9], 1, WHOLE.url]);
  // Another post of the same site is not that page.
  it.world.windows.find(({ id }) => id === 1).url = "https://x.com/acme/status/13";
  it.state.opened.length = 0;
  await assert.rejects(it.tab.openBeside(PROFILE, HOW), { code: "pageChanged" });
  assert.deepEqual([it.state.opened, it.world.closed], [[], [9]], "nothing is opened");
  assert.equal(isSamePage("https://twitter.com/acme/status/12?s=20", WHOLE.url), true, "the same post under the site's other address");
  assert.equal(isSamePage("", ""), false);
});

test("the last look before a comment is published happens on both ways to Chrome, and its refusal presses nothing", async (t) => {
  const { browser, driver } = await setup(t);
  const order = [];
  let refusal = null;
  const recheck = async () => { order.push("look"); if (refusal) throw refusal; };
  const claimPress = { act: (_id, action, perform) => perform(action, { recheck }) };
  const lent = { state: () => ({ url: "https://shop.example/signup" }), addressNow: async () => "https://shop.example/signup", act: async () => { order.push("press"); return {}; } };
  const presses = () => driver.calls.filter(([name]) => name === "button").length;
  const inExtension = await serveBrowser(t, { lentTabs: { ...NO_LENT_TAB, get: () => lent }, claimPress });
  await browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/signup" } });
  const session = await browser.get(AGENT).session();
  const batch = session.batch.bind(session);
  session.batch = (label, work, options) => { order.push("3 seconds"); return batch(label, work, options); };
  const onScreen = await serveBrowser(t, { computerBrowser: browser, claimPress });

  for (const [call, before] of [[inExtension, ["look"]], [onScreen, ["3 seconds", "look"]]]) {
    refusal = null;
    order.length = 0;
    assert.equal((await call("POST", "/action", { type: "click", selector: "Sign up" })).status, 200);
    assert.deepEqual(order.slice(0, before.length), before);
    const pressed = presses();
    refusal = Object.assign(new Error("The text changed."), { statusCode: 409 });
    order.length = 0;
    assert.equal((await call("POST", "/action", { type: "click", selector: "Sign up" })).status, 409);
    assert.deepEqual([order, presses()], [before, pressed]);
  }
  assert.ok(presses() > 0);
});
